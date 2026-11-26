import { logger } from "firebase-functions";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { openGate, PalgateError } from "./palgate/client.js";
import { findGate, type PalgateConfig } from "./palgate/config.js";

/**
 * Builds the MCP server and its tools. A fresh instance is created for every
 * HTTP request (stateless serving), so nothing here may rely on memory
 * surviving between calls.
 *
 * `config` is the parsed PALGATE_CONFIG secret, or the error explaining why it
 * could not be parsed. Then the gate tools report that error instead of failing silently.
 */
export function buildServer(config: PalgateConfig | Error): McpServer {
  const server = new McpServer({ name: "palgate", version: "0.2.0" });

  server.registerTool(
    "ping",
    {
      title: "Ping gate connector",
      description:
        "Checks that the PalGate gate connector is reachable. Use when the user asks to test or ping the gate connector.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const now = new Date().toISOString();
      logger.info("ping called", { at: now });
      return text(`pong — the gate connector is reachable (server time ${now}).`);
    },
  );

  server.registerTool(
    "list_gates",
    {
      title: "List gates",
      description: "Lists the gates this connector can open. The first one is the default.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      if (config instanceof Error) return failure(config.message);
      const lines = config.gates.map((g, i) => {
        const aliases = g.aliases.length > 0 ? ` (also: ${g.aliases.join(", ")})` : "";
        return `${i + 1}. ${g.name}${aliases}${i === 0 ? " [default]" : ""}`;
      });
      return text(lines.join("\n"));
    },
  );

  server.registerTool(
    "open_gate",
    {
      title: "Open gate",
      description:
        "Opens the user's PalGate-controlled gate (home or parking gate). Use when the user asks to open the gate. " +
        "Omit `gate` unless the user named a specific one.",
      inputSchema: z.object({
        gate: z
          .string()
          .optional()
          .describe('Which gate to open, if the user named one (e.g. "home", "parking"). Omit for the default gate.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ gate }) => {
      if (config instanceof Error) return failure(config.message);

      const target = findGate(config.gates, gate);
      if (!target) {
        logger.warn("open_gate: no matching gate", { requested: gate });
        return failure(`No gate matches "${gate}". Available gates: ${config.gates.map((g) => g.name).join(", ")}.`);
      }

      try {
        const reply = await openGate(config, target.deviceId, target.outputNum);
        logger.info("open_gate: opened", { requested: gate, gate: target.name, palgate: reply.msg });
        return text(`Opened ${target.name}.`);
      } catch (error) {
        const message = error instanceof PalgateError ? error.message : `Unexpected error: ${String(error)}`;
        logger.error("open_gate: failed", { requested: gate, gate: target.name, error: message });
        return failure(`Could not open ${target.name}. ${message}`);
      }
    },
  );

  return server;
}

function text(message: string) {
  return { content: [{ type: "text" as const, text: message }] };
}

function failure(message: string) {
  return { ...text(message), isError: true };
}

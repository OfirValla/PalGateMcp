import { defineSecret } from "firebase-functions/params";
import { logger } from "firebase-functions";
import { onRequest } from "firebase-functions/v2/https";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { extractKey, keyMatches } from "./auth.js";
import { parseConfig, type PalgateConfig } from "./palgate/config.js";
import { buildServer } from "./server.js";

/** Shared secret Grok must send. Set it with `firebase functions:secrets:set MCP_API_KEY`. */
const MCP_API_KEY = defineSecret("MCP_API_KEY");
/** Linked-device credentials and gate list, written by `npm run link`. */
const PALGATE_CONFIG = defineSecret("PALGATE_CONFIG");

// Parsed once per instance: the secret's value is fixed for the life of an instance.
let config: PalgateConfig | Error | undefined;
function loadConfig(): PalgateConfig | Error {
  if (!config) {
    try {
      config = parseConfig(PALGATE_CONFIG.value());
    } catch (error) {
      config = error instanceof Error ? error : new Error(String(error));
      logger.error("PALGATE_CONFIG could not be loaded", { error: config.message });
    }
  }
  return config;
}

// One handler, built once per instance. It serves both the 2025-era (stateless
// streamable HTTP) and 2026-era MCP protocols, building a fresh server per request.
const mcp = toNodeHandler(
  createMcpHandler(() => buildServer(loadConfig()), {
    legacy: "stateless",
    onerror: (error) => logger.error("MCP handler error", error),
  }),
  { onerror: (error) => logger.error("MCP adapter error", error) },
);

export const palgateMcp = onRequest(
  {
    region: "europe-west1",
    secrets: [MCP_API_KEY, PALGATE_CONFIG],
    memory: "256MiB",
    timeoutSeconds: 30,
    maxInstances: 2, // caps cost and abuse; one person's gate needs nothing more
  },
  async (req, res) => {
    if (!keyMatches(extractKey(req), MCP_API_KEY.value())) {
      logger.warn("Rejected request with a missing or wrong API key", {
        method: req.method,
        userAgent: req.get("user-agent"),
      });
      res.status(401).json({ error: "unauthorized" });
      return;
    }

    const rpc = req.body as { method?: unknown; params?: { protocolVersion?: unknown; clientInfo?: unknown } } | undefined;
    const started = Date.now();
    res.on("finish", () => {
      logger.info("MCP request", {
        method: req.method,
        rpc: rpc?.method,
        // Shows which protocol version and client Grok uses when it connects.
        ...(rpc?.method === "initialize" && { protocolVersion: rpc.params?.protocolVersion, clientInfo: rpc.params?.clientInfo }),
        status: res.statusCode,
        ms: Date.now() - started,
        userAgent: req.get("user-agent"),
      });
    });

    // Firebase has already parsed the JSON body, so hand it over instead of re-reading the stream.
    await mcp(req, res, req.body);
  },
);

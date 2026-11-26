import { z } from "zod";
import type { PalgateCredentials, PalgateDevice } from "./client.js";

/**
 * The PALGATE_CONFIG secret: the linked device's credentials plus the gates
 * Grok may open. `npm run link` writes it as palgate-config.local.json.
 */
const GateSchema = z.object({
  name: z.string().min(1),
  deviceId: z.string().min(1),
  outputNum: z.number().int().min(1).default(1),
  aliases: z.array(z.string()).default([]),
});

const ConfigSchema = z.object({
  phoneNumber: z.string().regex(/^\d{6,15}$/, "digits only, international format, no '+'"),
  sessionToken: z.string().regex(/^[0-9a-fA-F]{32}$/, "32 hex characters"),
  tokenType: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  gates: z.array(GateSchema).min(1, "add at least one gate"),
});

export type GateConfig = z.infer<typeof GateSchema>;
export type PalgateConfig = z.infer<typeof ConfigSchema> & PalgateCredentials;

export function parseConfig(raw: string): PalgateConfig {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error("PALGATE_CONFIG is not valid JSON");
  }
  const result = ConfigSchema.safeParse(json);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`PALGATE_CONFIG is invalid: ${problems.join("; ")}`);
  }
  return result.data;
}

/**
 * Picks the gate the user asked for. No name, or a single configured gate,
 * gives the first gate. Otherwise match on name or alias: exact first, then
 * partial in either direction ("parking" matches "Parking gate").
 */
export function findGate(gates: GateConfig[], requested?: string): GateConfig | undefined {
  const wanted = requested?.trim().toLowerCase();
  if (!wanted || gates.length === 1) return gates[0];

  const labels = (g: GateConfig) => [g.name, ...g.aliases].map((label) => label.toLowerCase());
  return (
    gates.find((g) => labels(g).includes(wanted)) ??
    gates.find((g) => labels(g).some((label) => label.includes(wanted) || wanted.includes(label)))
  );
}

/** Turns PalGate's device list into one gate entry per enabled output, skipping local-only (Bluetooth) controllers. */
export function gatesFromDevices(devices: PalgateDevice[]): { gates: GateConfig[]; skipped: string[] } {
  const gates: GateConfig[] = [];
  const skipped: string[] = [];
  for (const device of devices) {
    if (device.localOnly) {
      skipped.push(`${device.name1 ?? device.id} (local-only, cannot be opened over the internet)`);
      continue;
    }
    const outputs = Object.keys(device)
      .map((key) => /^output(\d+)$/.exec(key))
      .filter((m): m is RegExpExecArray => m !== null && Boolean(device[m[0]]))
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b);
    for (const outputNum of outputs.length > 0 ? outputs : [1]) {
      const label = device[`customName${outputNum}`] || device[`name${outputNum}`] || device.id;
      gates.push({ name: String(label), deviceId: device.id, outputNum, aliases: [] });
    }
  }
  return { gates, skipped };
}

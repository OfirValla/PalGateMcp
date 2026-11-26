// Opens a gate directly from this PC with palgate-config.local.json, to check
// the linked credentials before deploying. THIS REALLY OPENS THE GATE.
//
// Run from the functions folder:  npm run open-gate                 (default gate)
//                                 npm run open-gate -- "parking"    (by name or alias)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openGate } from "../lib/palgate/client.js";
import { findGate, parseConfig } from "../lib/palgate/config.js";

const configPath = fileURLToPath(new URL("../../palgate-config.local.json", import.meta.url));

try {
  const config = parseConfig(readFileSync(configPath, "utf8"));
  const requested = process.argv[2];
  const gate = findGate(config.gates, requested);
  if (!gate) throw new Error(`No gate matches "${requested}". Gates: ${config.gates.map((g) => g.name).join(", ")}`);

  const reply = await openGate(config, gate.deviceId, gate.outputNum);
  console.log(`Opened ${gate.name}. PalGate replied: ${reply.msg ?? "ok"}`);
} catch (error) {
  console.error(`Failed: ${error.code === "ENOENT" ? `${configPath} not found. Run "npm run link" first.` : error.message}`);
  process.exit(1);
}

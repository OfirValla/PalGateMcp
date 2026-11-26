// Links this project to your PalGate account as a "linked device", the same
// way the PalGate app links a second phone, then writes palgate-config.local.json
// in the project root. Your phone stays logged in.
//
// Run from the functions folder:  npm run link
// Add --force to link again and overwrite an existing config.

import { randomUUID } from "node:crypto";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { checkToken, listDevices, waitForDeviceLink } from "../lib/palgate/client.js";
import { gatesFromDevices } from "../lib/palgate/config.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const configPath = `${root}palgate-config.local.json`;
const qrPath = `${root}palgate-link-qr.local.png`;
const TOKEN_TYPES = ["SMS login", "primary linked device", "secondary linked device"];

async function main() {
  if (existsSync(configPath) && !process.argv.includes("--force")) {
    throw new Error(`${configPath} already exists. Run "npm run link -- --force" to link again and overwrite it.`);
  }

  const linkId = randomUUID();
  const payload = `{"id": "${linkId}"}`; // the exact format the app expects
  await QRCode.toFile(qrPath, payload, { errorCorrectionLevel: "L", scale: 12, margin: 4 });
  console.log(await QRCode.toString(payload, { type: "terminal", small: true, errorCorrectionLevel: "L" }));
  console.log("In the PalGate app: menu (top-left) → Linked Devices → Link a Device, then scan this QR code.");
  console.log(`If it is hard to scan, open this image instead: ${qrPath}`);
  console.log("Waiting for the scan (up to 5 minutes)...\n");

  let creds;
  try {
    creds = await waitForDeviceLink(linkId, 5 * 60_000);
  } finally {
    rmSync(qrPath, { force: true });
  }
  console.log(`Linked as ${mask(creds.phoneNumber)} (${TOKEN_TYPES[creds.tokenType]}).`);

  await checkToken(creds);
  console.log("Token check: OK");

  const { gates, skipped } = gatesFromDevices(await listDevices(creds));
  for (const note of skipped) console.log(`Skipped: ${note}`);
  if (gates.length === 0) {
    throw new Error("Linked, but this account has no gates that can be opened over the internet.");
  }

  writeFileSync(configPath, `${JSON.stringify({ ...creds, gates }, null, 2)}\n`);
  console.log(`\nFound ${gates.length} gate(s). The first is the default:`);
  gates.forEach((g, i) => console.log(`  ${i + 1}. ${g.name}  (device ${g.deviceId}, output ${g.outputNum})`));
  console.log(`\nSaved to ${configPath}`);
  console.log("It holds your PalGate session token. Keep it private; it is excluded from git.");
  console.log("\nNext:");
  console.log('  1. Optional: rename gates, reorder them or add "aliases" in that file.');
  console.log('  2. Optional: test from this PC (this really opens the gate):  npm run open-gate');
  console.log("  3. From the project root:");
  console.log("       firebase functions:secrets:set PALGATE_CONFIG --data-file palgate-config.local.json");
  console.log("       firebase deploy --only functions");
}

function mask(phone) {
  return `${phone.slice(0, 3)}…${phone.slice(-3)}`;
}

main().catch((error) => {
  const timedOut = error?.name === "TimeoutError";
  console.error(`\nLinking failed: ${timedOut ? "no scan within 5 minutes. Run it again." : error.message}`);
  process.exit(1);
});

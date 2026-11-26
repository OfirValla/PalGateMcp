import { createCipheriv, createDecipheriv } from "node:crypto";

/**
 * How the session token was obtained. It sets the first byte of every derived token.
 *   0 = SMS login, 1 = first linked device ("primary"), 2 = second linked device ("secondary")
 */
export type TokenType = 0 | 1 | 2;

const TYPE_MARKER: Record<TokenType, number> = { 0: 0x01, 1: 0x11, 2: 0x21 };
const BASE_KEY = Buffer.from("fad3257281290000000000003ab45a65", "hex");
const TIMESTAMP_OFFSET = 2; // seconds; the value the official app uses

/**
 * Builds the short-lived `X-Bt-Token` header PalGate's API expects. A token is
 * valid for about 5 seconds, so make a fresh one for every request.
 *
 * Algorithm from the reverse-engineered pylgate project (GPLv3,
 * https://github.com/DonutByte/pylgate). pylgate's hand-written AES names its
 * modes the other way round: its "encrypt" is standard AES-128 decryption and
 * vice versa. test/token.test.mjs checks this against a line-by-line port.
 */
export function generateDerivedToken(
  sessionTokenHex: string,
  phoneNumber: string,
  tokenType: TokenType,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string {
  if (!/^[0-9a-fA-F]{32}$/.test(sessionTokenHex)) {
    throw new Error("PalGate session token must be 32 hex characters");
  }
  if (!/^\d{6,15}$/.test(phoneNumber)) {
    throw new Error("PalGate phone number must be digits only, in international format without '+'");
  }
  if (!(tokenType in TYPE_MARKER)) {
    throw new Error(`Unknown PalGate token type: ${tokenType}`);
  }

  // The phone number is used as the low 48 bits, big-endian.
  const phone64 = Buffer.alloc(8);
  phone64.writeBigUInt64BE(BigInt(phoneNumber));
  const phone48 = phone64.subarray(2);

  const step1Key = Buffer.from(BASE_KEY);
  phone48.copy(step1Key, 6);
  const step2Key = aesBlock("decrypt", step1Key, Buffer.from(sessionTokenHex, "hex"));

  const block = Buffer.alloc(16);
  block[1] = 0x0a;
  block[2] = 0x0a;
  block.writeUInt32BE(nowSeconds + TIMESTAMP_OFFSET, 10);
  const step2 = aesBlock("encrypt", step2Key, block);

  return Buffer.concat([Buffer.of(TYPE_MARKER[tokenType]), phone48, step2]).toString("hex").toUpperCase();
}

function aesBlock(mode: "encrypt" | "decrypt", key: Buffer, block: Buffer): Buffer {
  const cipher =
    mode === "encrypt" ? createCipheriv("aes-128-ecb", key, null) : createDecipheriv("aes-128-ecb", key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(block), cipher.final()]);
}

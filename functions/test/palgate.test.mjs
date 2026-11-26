// Run from the functions folder: npm test
//
// The token test compares generateDerivedToken (which uses Node's built-in AES)
// with a line-by-line JavaScript port of pylgate's own hand-written AES and
// token code. The port is checked against the FIPS-197 AES example first.

import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import { test } from "node:test";
import { generateDerivedToken } from "../lib/palgate/token.js";
import { findGate, gatesFromDevices, parseConfig } from "../lib/palgate/config.js";

// ---- Reference port of pylgate/_aes.py -------------------------------------

const S_BOX = new Uint8Array(256);
const INVERSE_S_BOX = new Uint8Array(256);
{
  const rotl = (x, n) => ((x << n) | (x >> (8 - n))) & 0xff;
  let p = 1;
  let q = 1;
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0)) & 0xff; // p *= 3 in GF(2^8)
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    q &= 0xff;
    if (q & 0x80) q ^= 0x09; // q /= 3
    S_BOX[p] = q ^ rotl(q, 1) ^ rotl(q, 2) ^ rotl(q, 3) ^ rotl(q, 4) ^ 0x63;
  } while (p !== 1);
  S_BOX[0] = 0x63;
  for (let i = 0; i < 256; i++) INVERSE_S_BOX[S_BOX[i]] = i;
}
const RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];
const mul2 = (v) => ((v << 1) ^ (v & 0x80 ? 0x1b : 0)) & 0xff;

function pylgateAes(stateIn, keyIn, encrypt) {
  const s = Uint8Array.from(stateIn);
  const k = Uint8Array.from(keyIn);
  const expandKey = (rcon) => {
    k[0] = S_BOX[k[13]] ^ k[0] ^ rcon;
    k[1] = S_BOX[k[14]] ^ k[1];
    k[2] = S_BOX[k[15]] ^ k[2];
    k[3] = S_BOX[k[12]] ^ k[3];
  };
  if (encrypt) {
    for (let rnd = 0; rnd < 10; rnd++) {
      expandKey(RCON[rnd]);
      for (let i = 4; i < 16; i++) k[i] ^= k[i - 4];
    }
    for (let i = 0; i < 16; i++) s[i] ^= k[i];
  }
  for (let rnd = 0; rnd < 10; rnd++) {
    if (encrypt) {
      for (let i = 15; i > 3; i--) k[i] ^= k[i - 4];
      expandKey(RCON[9 - rnd]);
    } else {
      for (let i = 0; i < 16; i++) s[i] = S_BOX[s[i] ^ k[i]];
      let b1 = s[1];
      s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = b1;
      b1 = s[2];
      let b2 = s[6];
      s[2] = s[10]; s[6] = s[14]; s[10] = b1; s[14] = b2;
      b1 = s[15];
      s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = b1;
    }
    if ((rnd > 0 && encrypt) || (rnd < 9 && !encrypt)) {
      for (let i = 0; i < 4; i++) {
        const c = i << 2;
        if (encrypt) {
          const b1 = mul2(mul2(s[c] ^ s[c + 2]));
          const b2 = mul2(mul2(s[c + 1] ^ s[c + 3]));
          s[c] ^= b1; s[c + 1] ^= b2; s[c + 2] ^= b1; s[c + 3] ^= b2;
        }
        const b1 = s[c] ^ s[c + 1] ^ s[c + 2] ^ s[c + 3];
        const b2 = s[c];
        s[c] = s[c] ^ mul2(s[c] ^ s[c + 1]) ^ b1;
        s[c + 1] = s[c + 1] ^ mul2(s[c + 1] ^ s[c + 2]) ^ b1;
        s[c + 2] = s[c + 2] ^ mul2(s[c + 2] ^ s[c + 3]) ^ b1;
        s[c + 3] = s[c + 3] ^ mul2(s[c + 3] ^ b2) ^ b1;
      }
    }
    if (encrypt) {
      let b1 = s[13];
      s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = b1;
      b1 = s[10];
      const b2 = s[14];
      s[10] = s[2]; s[14] = s[6]; s[2] = b1; s[6] = b2;
      b1 = s[3];
      s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = b1;
      for (let i = 0; i < 16; i++) s[i] = INVERSE_S_BOX[s[i]] ^ k[i];
    } else {
      expandKey(RCON[rnd]);
      for (let i = 4; i < 16; i++) k[i] ^= k[i - 4];
    }
  }
  if (!encrypt) for (let i = 0; i < 16; i++) s[i] ^= k[i];
  return s;
}

// ---- Reference port of pylgate/token_generator.py ---------------------------

function pylgateToken(sessionHex, phone, tokenType, ts) {
  const p = BigInt(phone);
  const packed = Buffer.alloc(8);
  packed.writeBigUInt64BE(p); // struct.pack(">Q", phone)
  const key = Uint8Array.from([0xfa, 0xd3, 0x25, 0x72, 0x81, 0x29, 0, 0, 0, 0, 0, 0, 0x3a, 0xb4, 0x5a, 0x65]);
  key.set(packed.subarray(2), 6);
  const step1 = pylgateAes(Buffer.from(sessionHex, "hex"), key, true);
  const state = new Uint8Array(16);
  state.set([0x0a, 0x0a], 1); // struct.pack("<H", 0xA0A)
  new DataView(state.buffer).setUint32(10, ts + 2); // struct.pack(">I", ts + TIMESTAMP_OFFSET)
  const step2 = pylgateAes(state, step1, false);
  const out = new Uint8Array(23);
  out[0] = [0x01, 0x11, 0x21][tokenType];
  out[1] = Number((p >> 0x28n) & 0xffn);
  out[2] = Number((p >> 0x20n) & 0xffn);
  out[3] = Number((p >> 0x18n) & 0xffn);
  out.set(packed.subarray(5, 8), 4);
  out.set(step2, 7);
  return Buffer.from(out).toString("hex").toUpperCase();
}

// ---- Tests -----------------------------------------------------------------

test("reference AES port matches the FIPS-197 example", () => {
  assert.equal(Buffer.from(S_BOX.subarray(0, 4)).toString("hex"), "637c777b");
  const key = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex");
  const plain = Buffer.from("00112233445566778899aabbccddeeff", "hex");
  const cipher = Buffer.from("69c4e0d86a7b0430d8cdb78070b4c55a", "hex");
  // pylgate's names are swapped: is_encrypt=False encrypts, is_encrypt=True decrypts.
  assert.deepEqual(Buffer.from(pylgateAes(plain, key, false)), cipher);
  assert.deepEqual(Buffer.from(pylgateAes(cipher, key, true)), plain);
});

test("generateDerivedToken matches the pylgate reference for random inputs", () => {
  for (let i = 0; i < 300; i++) {
    const session = randomBytes(16).toString("hex");
    const phone = String(972_500_000_000 + randomInt(1_000_000_000));
    const type = i % 3;
    const ts = 1_700_000_000 + randomInt(100_000_000);
    assert.equal(generateDerivedToken(session, phone, type, ts), pylgateToken(session, phone, type, ts));
  }
});

test("token layout: type marker, phone number, 16-byte block", () => {
  const token = generateDerivedToken("00".repeat(16), "972501234567", 1, 1_800_000_000);
  assert.equal(token.length, 46);
  assert.equal(token.slice(0, 2), "11");
  assert.equal(token.slice(2, 14), (972501234567).toString(16).padStart(12, "0").toUpperCase());
});

test("generateDerivedToken rejects bad input", () => {
  assert.throws(() => generateDerivedToken("abc", "972501234567", 1));
  assert.throws(() => generateDerivedToken("00".repeat(16), "+972501234567", 1));
  assert.throws(() => generateDerivedToken("00".repeat(16), "972501234567", 3));
});

const config = parseConfig(
  JSON.stringify({
    phoneNumber: "972501234567",
    sessionToken: "00".repeat(16),
    tokenType: 1,
    gates: [
      { name: "Home gate", deviceId: "A1" },
      { name: "Parking", deviceId: "B2", outputNum: 2, aliases: ["חניה", "garage"] },
    ],
  }),
);

test("parseConfig fills defaults and rejects broken configs", () => {
  assert.equal(config.gates[0].outputNum, 1);
  assert.deepEqual(config.gates[0].aliases, []);
  assert.throws(() => parseConfig("not json"), /not valid JSON/);
  assert.throws(() => parseConfig(JSON.stringify({ ...config, gates: [] })), /at least one gate/);
});

test("findGate picks by name, alias or partial match, defaulting to the first gate", () => {
  assert.equal(findGate(config.gates)?.deviceId, "A1");
  assert.equal(findGate(config.gates, "parking")?.deviceId, "B2");
  assert.equal(findGate(config.gates, "חניה")?.deviceId, "B2");
  assert.equal(findGate(config.gates, "the garage")?.deviceId, "B2");
  assert.equal(findGate(config.gates, "home")?.deviceId, "A1");
  assert.equal(findGate(config.gates, "office"), undefined);
  assert.equal(findGate(config.gates.slice(0, 1), "office")?.deviceId, "A1"); // one gate: always that one
});

test("gatesFromDevices makes one gate per enabled output and skips local-only controllers", () => {
  const { gates, skipped } = gatesFromDevices([
    { id: "A1", name1: "Main", output1: true, output2: false },
    { id: "B2", name1: "Lot", customName2: "Lot exit", output1: true, output2: true },
    { id: "C3", name1: "Shed", localOnly: true, output1: true },
  ]);
  assert.deepEqual(
    gates.map((g) => [g.name, g.deviceId, g.outputNum]),
    [["Main", "A1", 1], ["Lot", "B2", 1], ["Lot exit", "B2", 2]],
  );
  assert.equal(skipped.length, 1);
});

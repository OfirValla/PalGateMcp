import { generateDerivedToken, type TokenType } from "./token.js";

const BASE_URL = "https://api1.pal-es.com/v1/bt/";
const USER_AGENT = "okhttp/4.9.3"; // the Android app's HTTP client

/** What a PalGate request needs to authenticate as the linked device. */
export interface PalgateCredentials {
  phoneNumber: string;
  sessionToken: string;
  tokenType: TokenType;
}

/** One gate controller as returned by `GET devices`. Only the fields used here are typed. */
export interface PalgateDevice {
  id: string;
  name1?: string;
  localOnly?: boolean;
  [field: string]: unknown;
}

interface PalgateReply {
  status?: string;
  err?: unknown;
  msg?: string;
}

export class PalgateError extends Error {}

/** GET an authenticated PalGate endpoint. Throws PalgateError unless the reply says `status: "ok"`. */
export async function palgateGet<T extends object>(path: string, creds: PalgateCredentials): Promise<T & PalgateReply> {
  const token = generateDerivedToken(creds.sessionToken, creds.phoneNumber, creds.tokenType);
  return request<T>(path, { "User-Agent": USER_AGENT, "X-Bt-Token": token }, 10_000);
}

export function checkToken(creds: PalgateCredentials) {
  return palgateGet("user/check-token", creds);
}

export async function listDevices(creds: PalgateCredentials): Promise<PalgateDevice[]> {
  const reply = await palgateGet<{ devices?: PalgateDevice[] }>("devices", creds);
  return reply.devices ?? [];
}

/** Triggers a gate relay. `outputNum` picks the output on controllers that drive more than one gate. */
export function openGate(creds: PalgateCredentials, deviceId: string, outputNum = 1) {
  return palgateGet(`device/${encodeURIComponent(deviceId)}/open-gate?openBy=100&outputNum=${outputNum}`, creds);
}

/**
 * Starts the "Link a Device" flow. The QR code shown to the user must contain
 * `{"id": "<linkId>"}`. This call blocks until the app scans it (or times out),
 * then returns the new linked device's credentials.
 */
export async function waitForDeviceLink(linkId: string, timeoutMs: number): Promise<PalgateCredentials> {
  const reply = await request<{ user?: { id?: unknown; token?: unknown }; secondary?: unknown }>(
    `un/secondary/init/${encodeURIComponent(linkId)}`,
    { "User-Agent": USER_AGENT },
    timeoutMs,
  );
  const phoneNumber = String(reply.user?.id ?? "");
  const sessionToken = String(reply.user?.token ?? "");
  const tokenType = Number(reply.secondary);
  if (!phoneNumber || !/^[0-9a-fA-F]{32}$/.test(sessionToken) || ![0, 1, 2].includes(tokenType)) {
    throw new PalgateError("PalGate's link reply was missing the phone number, session token or token type");
  }
  return { phoneNumber, sessionToken, tokenType: tokenType as TokenType };
}

async function request<T extends object>(
  path: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<T & PalgateReply> {
  const res = await fetch(BASE_URL + path, { headers, signal: AbortSignal.timeout(timeoutMs) });
  let body: T & PalgateReply;
  try {
    body = (await res.json()) as T & PalgateReply;
  } catch {
    throw new PalgateError(`PalGate returned HTTP ${res.status} with a non-JSON body`);
  }
  if (!res.ok || body.err || body.status !== "ok") {
    throw new PalgateError(`PalGate request failed (HTTP ${res.status}): ${body.msg ?? String(body.err ?? "unknown error")}`);
  }
  return body;
}

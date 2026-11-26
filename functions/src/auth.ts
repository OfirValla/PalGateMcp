import { timingSafeEqual } from "node:crypto";

/** The parts of an incoming HTTP request the key check reads. */
export interface KeyedRequest {
  path: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * Pulls the caller's API key from the request. Three places are accepted,
 * because it is not yet known which ones Grok's custom-connector form supports:
 *   1. `Authorization: Bearer <key>`
 *   2. `x-api-key: <key>`
 *   3. the URL path, as in `https://.../mcp/<key>`
 */
export function extractKey(req: KeyedRequest): string | undefined {
  const authorization = header(req, "authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    return authorization.slice("bearer ".length).trim();
  }

  const apiKey = header(req, "x-api-key");
  if (apiKey) return apiKey.trim();

  const segment = req.path.split("/").find((part) => part.length > 0);
  return segment ? decodeURIComponent(segment) : undefined;
}

/** Compares in constant time, so response timing reveals nothing about the key. */
export function keyMatches(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function header(req: KeyedRequest, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

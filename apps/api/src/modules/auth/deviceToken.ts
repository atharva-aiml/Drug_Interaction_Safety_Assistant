import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * "Known device" token (OWASP Authentication Cheat Sheet, device cookies).
 *
 * Issued after a successful login and kept by the browser as an HttpOnly
 * cookie. The per-account failed-login limit doesn't apply to a request that
 * carries a valid one for that same account, so an attacker spraying wrong
 * passwords at a known username can't lock its real owner out of a browser
 * they've used before. It is not a credential: the password is still checked,
 * and the per-IP limit still applies.
 *
 * Format: v1.<base64url JSON {u, iat}>.<base64url HMAC-SHA256>
 */
const VERSION = "v1";
export const DEVICE_TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000;

function sign(key: Buffer, data: string): string {
  return createHmac("sha256", key).update(data).digest("base64url");
}

export function issueDeviceToken(key: Buffer, usernameLower: string, now: Date = new Date()): string {
  const payload = Buffer.from(JSON.stringify({ u: usernameLower, iat: now.getTime() })).toString("base64url");
  return `${VERSION}.${payload}.${sign(key, `${VERSION}.${payload}`)}`;
}

/** True only for an untampered, unexpired token issued for exactly this (lowercased) username. */
export function isValidDeviceToken(key: Buffer, token: string | undefined, usernameLower: string, now: Date = new Date()): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return false;
  const expected = Buffer.from(sign(key, `${parts[0]}.${parts[1]}`));
  const actual = Buffer.from(parts[2]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
  try {
    const { u, iat } = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { u?: unknown; iat?: unknown };
    return u === usernameLower && typeof iat === "number" && iat <= now.getTime() && now.getTime() - iat < DEVICE_TOKEN_TTL_MS;
  } catch {
    return false;
  }
}

/** Separate key from the JWT signing key, derived from the same secret. */
export function deriveDeviceKey(secret: string): Buffer {
  return createHmac("sha256", secret).update("disa-device-token-v1").digest();
}

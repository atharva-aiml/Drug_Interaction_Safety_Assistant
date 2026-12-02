import { CookieOptions, Request } from "express";
import { config } from "../config.js";

export const SESSION_COOKIE = "disa_session";
export const DEVICE_COOKIE = "disa_device";

/** Minimal Cookie header parser (avoids adding cookie-parser for two cookies). */
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name || name in out) continue;
    let value = part.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

export function readCookie(req: Request, name: string): string | undefined {
  return parseCookies(req.headers.cookie)[name];
}

/**
 * HttpOnly, so page scripts (and therefore any XSS) can never read the token.
 *
 * Production: the web app (vercel.app) and the API (run.app) are different
 * sites, so the cookie must be SameSite=None + Secure to be sent at all, and
 * Partitioned (CHIPS) so browsers that block third-party cookies (Safari,
 * Firefox) still keep it, scoped to the web app's site. Partitioning also means
 * a page on any OTHER site can't make the browser send it (CSRF).
 *
 * Local dev: web (localhost:5173) and API (localhost:4000) are the same site,
 * so plain SameSite=Lax over http works.
 */
export function cookieOptions(maxAgeMs: number, path = "/"): CookieOptions {
  return config.isProduction
    ? { httpOnly: true, secure: true, sameSite: "none", partitioned: true, path, maxAge: maxAgeMs }
    : { httpOnly: true, secure: false, sameSite: "lax", path, maxAge: maxAgeMs };
}

/** Same attributes minus maxAge — a cookie is only cleared when name, path and attributes match. */
export function clearCookieOptions(path = "/"): CookieOptions {
  const { maxAge: _maxAge, ...rest } = cookieOptions(0, path);
  return rest;
}

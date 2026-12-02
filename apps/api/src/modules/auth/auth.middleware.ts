import { NextFunction, Request, Response } from "express";
import { clearCookieOptions, readCookie, SESSION_COOKIE } from "../../lib/cookies.js";
import { authenticateToken, AuthTokenPayload } from "./auth.service.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
    }
  }
}

/**
 * The web client sends this header on every request. A page on another site
 * can only add a custom header after a CORS preflight, which only the
 * configured web origins pass — so a cookie-authenticated write that lacks it
 * didn't come from our app (CSRF defense in depth on top of the partitioned
 * cookie).
 */
export const CSRF_HEADER = "x-disa-client";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function unauthenticated(res: Response, message: string) {
  return res.status(401).json({ error: { code: "UNAUTHENTICATED", message } });
}

/**
 * Accepts either `Authorization: Bearer <token>` (API clients, and the web app
 * when the browser refuses the cookie) or the HttpOnly session cookie. Either
 * way the token's session must still exist in the database, and `req.user`
 * carries the role from the database, not from the token.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const bearer = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : undefined;
  const cookieToken = bearer ? undefined : readCookie(req, SESSION_COOKIE);
  const token = bearer ?? cookieToken;

  if (!token) {
    return unauthenticated(res, "Missing bearer token.");
  }
  if (cookieToken && !SAFE_METHODS.has(req.method) && !req.headers[CSRF_HEADER]) {
    return res.status(403).json({ error: { code: "CSRF_CHECK_FAILED", message: "Missing client header." } });
  }

  authenticateToken(token)
    .then((user) => {
      if (!user) {
        if (cookieToken) res.clearCookie(SESSION_COOKIE, clearCookieOptions());
        return unauthenticated(res, "Invalid or expired session. Please log in again.");
      }
      req.user = user;
      next();
    })
    .catch(next);
}

/** Must run after requireAuth (System Architecture §5, step 7: admin routes require role === admin, else 403). */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ error: { code: "FORBIDDEN", message: "Admin role required." } });
  }
  next();
}

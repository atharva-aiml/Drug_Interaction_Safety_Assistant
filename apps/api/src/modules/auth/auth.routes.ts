import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { clearCookieOptions, cookieOptions, DEVICE_COOKIE, SESSION_COOKIE } from "../../lib/cookies.js";
import { loginIpLimiter, loginUsernameLimiter, registerLimiter } from "../../lib/rateLimits.js";
import { requireAuth } from "./auth.middleware.js";
import { AuthError, login, logout, register, TOKEN_TTL_SECONDS } from "./auth.service.js";
import { DEVICE_TOKEN_TTL_MS } from "./deviceToken.js";

export const authRouter = Router();

// Letters, digits and . _ - @ + (so an email address works as a username);
// no whitespace or control/look-alike characters that could impersonate
// another user's name. Uniqueness is case-insensitive (auth.repository.ts).
const USERNAME_PATTERN = /^[A-Za-z0-9._@+-]{3,64}$/;
const MIN_PASSWORD_LENGTH = 8;
// bcrypt silently ignores everything past 72 bytes — reject instead of letting
// a user believe the rest of a long passphrase is protecting them.
const MAX_PASSWORD_BYTES = 72;
// The device cookie is only ever needed by the login route.
const DEVICE_COOKIE_PATH = "/api/v1/auth";

authRouter.post("/register", registerLimiter, asyncHandler(async (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) {
    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Username must be 3–64 characters: letters, numbers, and . _ - @ + only.",
      },
    });
  }
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH || Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
    return res.status(400).json({
      error: { code: "VALIDATION_ERROR", message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters and at most ${MAX_PASSWORD_BYTES} bytes.` },
    });
  }
  try {
    await register(username, password);
    res.status(201).json({ username });
  } catch (err) {
    if (err instanceof AuthError) {
      return res.status(409).json({ error: { code: err.code, message: err.message } });
    }
    throw err;
  }
}));

/**
 * Sets the session as an HttpOnly cookie (page scripts can't read it) plus a
 * long-lived "known device" cookie. The token is also returned in the body
 * ONLY so the web app can fall back to holding it in memory (never storage)
 * when a browser refuses the cookie; it checks `GET /auth/session` first and
 * discards the body token when the cookie works.
 */
authRouter.post("/login", loginIpLimiter, loginUsernameLimiter, asyncHandler(async (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
    return res.status(400).json({
      error: { code: "VALIDATION_ERROR", message: "username and password are required." },
    });
  }
  try {
    const result = await login(username, password);
    res.cookie(SESSION_COOKIE, result.token, cookieOptions(TOKEN_TTL_SECONDS * 1000));
    res.cookie(DEVICE_COOKIE, result.deviceToken, cookieOptions(DEVICE_TOKEN_TTL_MS, DEVICE_COOKIE_PATH));
    res.status(200).json({ token: result.token, expiresAt: result.expiresAt, role: result.role, username: result.username });
  } catch (err) {
    if (err instanceof AuthError) {
      return res.status(401).json({ error: { code: err.code, message: err.message } });
    }
    throw err;
  }
}));

/** Who am I — used by the web app on load to restore a session from the cookie. */
authRouter.get("/session", requireAuth, (req, res) => {
  res.status(200).json({ username: req.user!.username, role: req.user!.role });
});

/** Ends this session server-side: the token stops working everywhere immediately. */
authRouter.post("/logout", requireAuth, asyncHandler(async (req, res) => {
  await logout(req.user!.sid);
  res.clearCookie(SESSION_COOKIE, clearCookieOptions());
  res.status(200).json({ loggedOut: true });
}));

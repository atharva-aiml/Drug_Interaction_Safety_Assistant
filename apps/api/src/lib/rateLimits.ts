import { Request, Response } from "express";
import rateLimit, { ipKeyGenerator, Options } from "express-rate-limit";
import { DEVICE_COOKIE, readCookie } from "./cookies.js";
import { Neo4jRateLimitStore } from "./neo4jRateLimitStore.js";
import { hasValidDeviceToken } from "../modules/auth/auth.service.js";

/**
 * Rate limits.
 *
 * The security-relevant limiters (login, sign-up, LLM calls) keep their
 * counters in Neo4j (`Neo4jRateLimitStore`), so they hold across every Cloud
 * Run instance. If the store can't be reached the request fails (500) rather
 * than skipping the limit.
 *
 * `apiLimiter` — the coarse flood brake on every route — deliberately stays
 * in memory: putting it in the database would turn every request of a flood
 * into a database write, making the limiter itself the bottleneck.
 *
 * Every limiter answers in the API's normal `{ error: { code, message } }` shape
 * (the web client reads `error.message`), with standard `RateLimit-*` and
 * `Retry-After` headers.
 */
function limiter(code: string, message: string, options: Partial<Options>) {
  return rateLimit({
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req: Request, res: Response, _next, opts) => {
      res.status(opts.statusCode).json({ error: { code, message } });
    },
    ...options,
  });
}

function clientIp(req: Request): string {
  // Collapses IPv6 addresses to their /56 so one client can't rotate through
  // its own address block to get fresh buckets.
  return ipKeyGenerator(req.ip ?? "unknown");
}

function requestedUsername(req: Request): string {
  return typeof req.body?.username === "string" ? req.body.username.toLowerCase().slice(0, 128) : "";
}

/** Blanket ceiling for every /api/v1 route, per client IP (in-memory, per instance — see above). */
export const apiLimiter = limiter("RATE_LIMITED", "Too many requests. Please slow down and try again shortly.", {
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  keyGenerator: clientIp,
});

/** Failed logins per client IP (successful logins don't count). */
export const loginIpLimiter = limiter("TOO_MANY_LOGIN_ATTEMPTS", "Too many failed sign-in attempts. Please wait 15 minutes and try again.", {
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: clientIp,
  store: new Neo4jRateLimitStore("login-ip"),
});

/**
 * Failed logins per target account, from any IP — stops a distributed
 * password-guessing run against one account that the per-IP limit can't see.
 *
 * Skipped for a request carrying a valid "known device" cookie for that same
 * account (see auth/deviceToken.ts): without that exemption, anyone could lock
 * the real owner out just by sending 20 wrong passwords for their username.
 */
export const loginUsernameLimiter = limiter("TOO_MANY_LOGIN_ATTEMPTS", "Too many failed sign-in attempts for this account. Please wait and try again later, or sign in from a browser you've used before.", {
  windowMs: 60 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `user:${requestedUsername(req)}`,
  skip: (req) => {
    const username = requestedUsername(req);
    return username !== "" && hasValidDeviceToken(readCookie(req, DEVICE_COOKIE), username);
  },
  store: new Neo4jRateLimitStore("login-user"),
});

/** New accounts per client IP — a basic brake on scripted sign-ups. */
export const registerLimiter = limiter("TOO_MANY_REGISTRATIONS", "Too many accounts created from this network. Please try again later.", {
  windowMs: 60 * 60 * 1000,
  limit: 5,
  keyGenerator: clientIp,
  store: new Neo4jRateLimitStore("register-ip"),
});

/**
 * Endpoints that each trigger paid/quota-limited LLM calls (chat turns,
 * regenerate, edit, prescription parsing), per authenticated user. Must be
 * mounted AFTER `requireAuth` so `req.user` is set.
 */
export const llmLimiter = limiter("TOO_MANY_AI_REQUESTS", "You're sending messages too quickly. Please wait a minute and try again.", {
  windowMs: 60 * 1000,
  limit: 20,
  keyGenerator: (req) => (req.user ? `user:${req.user.sub}` : `ip:${clientIp(req)}`),
  store: new Neo4jRateLimitStore("llm"),
});

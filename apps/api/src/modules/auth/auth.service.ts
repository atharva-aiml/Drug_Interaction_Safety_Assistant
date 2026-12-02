import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { v4 as uuid } from "uuid";
import { config } from "../../config.js";
import {
  createAuthSession,
  createUser,
  deleteAuthSession,
  findUserBySession,
  findUserByUsername,
  normalizeUsername,
  UserRecord,
  UsernameTakenError,
} from "./auth.repository.js";
import { deriveDeviceKey, isValidDeviceToken, issueDeviceToken } from "./deviceToken.js";

export const TOKEN_TTL_SECONDS = 60 * 60 * 8; // 8 hours
const BCRYPT_COST = 12;
// Pin the algorithm on both sign and verify so a token can never pick its own
// (e.g. "none", or an asymmetric alg confused with the HMAC secret).
const JWT_ALGORITHM = "HS256" as const;
const JWT_ISSUER = "disa-api";
const JWT_AUDIENCE = "disa-web";

const deviceKey = deriveDeviceKey(config.jwtSecret);

export class AuthError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

// Compared against when the username doesn't exist, so an unknown username
// takes as long as a wrong password — otherwise response timing reveals which
// usernames are registered. Started at module load (not on the first unknown
// login) so even the first such request after a restart isn't slower.
const dummyHash: Promise<string> = bcrypt.hash(uuid(), BCRYPT_COST);

export async function register(username: string, password: string): Promise<void> {
  // Hash first so a taken and a free username take the same time to answer.
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const existing = await findUserByUsername(username);
  if (existing) {
    throw new AuthError("USERNAME_TAKEN", "Username is already registered.");
  }
  const user: UserRecord = { id: uuid(), username, passwordHash, role: "standard" };
  try {
    await createUser(user);
  } catch (err) {
    if (err instanceof UsernameTakenError) throw new AuthError("USERNAME_TAKEN", err.message);
    throw err;
  }
}

export interface LoginResult {
  token: string;
  expiresAt: string;
  role: UserRecord["role"];
  username: string;
  /** Not sent in the response body — set as an HttpOnly cookie by the route. */
  deviceToken: string;
}

export async function login(username: string, password: string): Promise<LoginResult> {
  const user = await findUserByUsername(username);
  if (!user) {
    await bcrypt.compare(password, await dummyHash);
    throw new AuthError("INVALID_CREDENTIALS", "Invalid username or password.");
  }
  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw new AuthError("INVALID_CREDENTIALS", "Invalid username or password.");
  }
  const now = new Date();
  const expiresAt = new Date(now.getTime() + TOKEN_TTL_SECONDS * 1000);
  const sessionId = uuid();
  await createAuthSession(user.id, sessionId, now, expiresAt);
  const token = jwt.sign(
    { sub: user.id, username: user.username, role: user.role, sid: sessionId },
    config.jwtSecret,
    { algorithm: JWT_ALGORITHM, expiresIn: TOKEN_TTL_SECONDS, issuer: JWT_ISSUER, audience: JWT_AUDIENCE }
  );
  return {
    token,
    expiresAt: expiresAt.toISOString(),
    role: user.role,
    username: user.username,
    deviceToken: issueDeviceToken(deviceKey, normalizeUsername(user.username), now),
  };
}

export interface AuthTokenPayload {
  sub: string;
  username: string;
  role: "standard" | "admin";
  /** AuthSession id — what logout deletes. */
  sid: string;
}

/**
 * Pure signature/claims check. Throws if the token is invalid, expired, has no
 * expiry, was signed with another algorithm or for another issuer/audience, or
 * is missing the expected claims. Does NOT check the session is still live —
 * use `authenticateToken` for that.
 */
export function verifyToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, config.jwtSecret, {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
  if (typeof decoded !== "object" || decoded === null) {
    throw new Error("Malformed token payload.");
  }
  const { sub, username, role, sid, exp } = decoded as Record<string, unknown>;
  if (
    typeof sub !== "string" ||
    typeof username !== "string" ||
    typeof sid !== "string" ||
    typeof exp !== "number" ||
    (role !== "standard" && role !== "admin")
  ) {
    throw new Error("Malformed token payload.");
  }
  return { sub, username, role, sid };
}

/**
 * Verifies the token AND that its session still exists in the database, and
 * returns the user's CURRENT username/role from there — so logout, a deleted
 * account or a demoted admin take effect on the very next request.
 * Returns undefined for any invalid or ended session.
 */
export async function authenticateToken(token: string): Promise<AuthTokenPayload | undefined> {
  let claims: AuthTokenPayload;
  try {
    claims = verifyToken(token);
  } catch {
    return undefined;
  }
  const user = await findUserBySession(claims.sub, claims.sid, new Date());
  if (!user) return undefined;
  return { sub: user.id, username: user.username, role: user.role, sid: claims.sid };
}

export async function logout(sessionId: string): Promise<void> {
  await deleteAuthSession(sessionId);
}

export function hasValidDeviceToken(deviceToken: string | undefined, username: string): boolean {
  return isValidDeviceToken(deviceKey, deviceToken, normalizeUsername(username));
}

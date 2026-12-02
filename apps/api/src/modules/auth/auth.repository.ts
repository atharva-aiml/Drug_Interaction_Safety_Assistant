import { getSession } from "../../db/neo4jClient.js";

export interface UserRecord {
  id: string;
  username: string;
  passwordHash: string;
  role: "standard" | "admin";
}

export class UsernameTakenError extends Error {
  constructor() {
    super("Username is already registered.");
  }
}

/**
 * Usernames are unique case-insensitively ("Alice" and "alice" are the same
 * account) so nobody can register a look-alike of an existing name. The
 * display spelling is kept in `username`; lookups and the unique constraint use
 * `usernameLower`.
 */
export function normalizeUsername(username: string): string {
  return username.toLowerCase();
}

function toUserRecord(props: Record<string, unknown>): UserRecord {
  return {
    id: props.id as string,
    username: props.username as string,
    passwordHash: props.passwordHash as string,
    role: props.role as UserRecord["role"],
  };
}

export async function findUserByUsername(username: string): Promise<UserRecord | undefined> {
  const session = getSession();
  try {
    const result = await session.run("MATCH (u:User {usernameLower: $usernameLower}) RETURN u LIMIT 1", {
      usernameLower: normalizeUsername(username),
    });
    if (result.records.length === 0) return undefined;
    return toUserRecord(result.records[0].get("u").properties);
  } finally {
    await session.close();
  }
}

export async function createUser(user: UserRecord): Promise<void> {
  const session = getSession();
  try {
    await session.run(
      `CREATE (u:User {id: $id, username: $username, usernameLower: $usernameLower, passwordHash: $passwordHash, role: $role})`,
      { ...user, usernameLower: normalizeUsername(user.username) }
    );
  } catch (err) {
    // The unique constraint on usernameLower closes the check-then-create race
    // between two simultaneous registrations of the same name.
    if ((err as { code?: string }).code === "Neo.ClientError.Schema.ConstraintValidationFailed") {
      throw new UsernameTakenError();
    }
    throw err;
  } finally {
    await session.close();
  }
}

/**
 * One AuthSession node per login. A token is only honoured while its session
 * node exists and hasn't expired, which is what makes logout, account deletion
 * and role changes take effect immediately instead of when the JWT expires.
 */
export async function createAuthSession(userId: string, sessionId: string, createdAt: Date, expiresAt: Date): Promise<void> {
  const session = getSession();
  try {
    await session.run(
      `MATCH (u:User {id: $userId})
       OPTIONAL MATCH (u)-[:HAS_AUTH_SESSION]->(old:AuthSession) WHERE old.expiresAt < $now
       DETACH DELETE old
       WITH DISTINCT u
       CREATE (u)-[:HAS_AUTH_SESSION]->(:AuthSession {id: $sessionId, createdAt: $createdAt, expiresAt: $expiresAt})`,
      { userId, sessionId, now: createdAt.toISOString(), createdAt: createdAt.toISOString(), expiresAt: expiresAt.toISOString() }
    );
  } finally {
    await session.close();
  }
}

/** The user behind a live (existing, unexpired) session — with the role as it is in the database right now. */
export async function findUserBySession(userId: string, sessionId: string, now: Date): Promise<UserRecord | undefined> {
  const session = getSession();
  try {
    const result = await session.run(
      `MATCH (u:User {id: $userId})-[:HAS_AUTH_SESSION]->(s:AuthSession {id: $sessionId})
       WHERE s.expiresAt > $now
       RETURN u`,
      { userId, sessionId, now: now.toISOString() }
    );
    if (result.records.length === 0) return undefined;
    return toUserRecord(result.records[0].get("u").properties);
  } finally {
    await session.close();
  }
}

export async function deleteAuthSession(sessionId: string): Promise<void> {
  const session = getSession();
  try {
    await session.run("MATCH (s:AuthSession {id: $sessionId}) DETACH DELETE s", { sessionId });
  } finally {
    await session.close();
  }
}

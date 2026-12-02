import { createHash } from "node:crypto";
import type { ClientRateLimitInfo, Options, Store } from "express-rate-limit";
import { getSession } from "../db/neo4jClient.js";

function toNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (value && typeof (value as { toNumber?: unknown }).toNumber === "function") {
    return (value as { toNumber: () => number }).toNumber();
  }
  return Number(value);
}

/**
 * express-rate-limit store backed by Neo4j, so every API instance shares the
 * same counters (Cloud Run can run several instances; an in-memory store would
 * multiply each limit by the instance count).
 *
 * One `RateLimitCounter {key, hits, resetAt}` node per client key per limiter.
 * Keys are SHA-256 hashed with the limiter's prefix, so no raw IP address or
 * username is stored. Expired counters are swept opportunistically.
 *
 * Increments take an explicit write lock first (`SET c._lock`) — the pattern
 * the Neo4j manual gives for read-modify-write without lost updates under
 * concurrent requests.
 */
export class Neo4jRateLimitStore implements Store {
  localKeys = false;
  private windowMs = 60_000;

  constructor(public prefix: string) {}

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private hashKey(key: string): string {
    return createHash("sha256").update(`${this.prefix}:${key}`).digest("hex");
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const session = getSession();
    try {
      const result = await session.run(
        "MATCH (c:RateLimitCounter {key: $key}) WHERE c.resetAt > $now RETURN c.hits AS hits, c.resetAt AS resetAt",
        { key: this.hashKey(key), now: Date.now() }
      );
      const record = result.records[0];
      if (!record) return undefined;
      return { totalHits: toNumber(record.get("hits")), resetTime: new Date(toNumber(record.get("resetAt"))) };
    } finally {
      await session.close();
    }
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const now = Date.now();
    const session = getSession();
    try {
      const result = await session.run(
        `MERGE (c:RateLimitCounter {key: $key})
           ON CREATE SET c.hits = 0, c.resetAt = $resetAt
         SET c._lock = true
         WITH c, c.resetAt <= $now AS expired, c.hits AS hits, c.resetAt AS resetAt
         SET c.hits = CASE WHEN expired THEN 1 ELSE hits + 1 END,
             c.resetAt = CASE WHEN expired THEN $resetAt ELSE resetAt END
         REMOVE c._lock
         RETURN c.hits AS hits, c.resetAt AS resetAt`,
        { key: this.hashKey(key), now, resetAt: now + this.windowMs }
      );
      const record = result.records[0];
      if (Math.random() < 0.02) void this.sweepExpired();
      return { totalHits: toNumber(record.get("hits")), resetTime: new Date(toNumber(record.get("resetAt"))) };
    } finally {
      await session.close();
    }
  }

  async decrement(key: string): Promise<void> {
    const session = getSession();
    try {
      await session.run(
        `MATCH (c:RateLimitCounter {key: $key})
         SET c._lock = true
         WITH c, c.hits AS hits
         SET c.hits = CASE WHEN hits > 0 THEN hits - 1 ELSE 0 END
         REMOVE c._lock`,
        { key: this.hashKey(key) }
      );
    } finally {
      await session.close();
    }
  }

  async resetKey(key: string): Promise<void> {
    const session = getSession();
    try {
      await session.run("MATCH (c:RateLimitCounter {key: $key}) DELETE c", { key: this.hashKey(key) });
    } finally {
      await session.close();
    }
  }

  private async sweepExpired(): Promise<void> {
    const session = getSession();
    try {
      await session.run("MATCH (c:RateLimitCounter) WHERE c.resetAt < $now WITH c LIMIT 1000 DELETE c", { now: Date.now() });
    } catch {
      // best-effort housekeeping
    } finally {
      await session.close();
    }
  }
}

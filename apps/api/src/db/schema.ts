import { getSession } from "./neo4jClient.js";

/** Graph constraints (System Architecture §3). Every statement is idempotent. */
export const CONSTRAINTS = [
  "CREATE CONSTRAINT drug_id_unique IF NOT EXISTS FOR (d:Drug) REQUIRE d.id IS UNIQUE",
  "CREATE CONSTRAINT user_id_unique IF NOT EXISTS FOR (u:User) REQUIRE u.id IS UNIQUE",
  "CREATE CONSTRAINT user_username_unique IF NOT EXISTS FOR (u:User) REQUIRE u.username IS UNIQUE",
  "CREATE CONSTRAINT user_username_lower_unique IF NOT EXISTS FOR (u:User) REQUIRE u.usernameLower IS UNIQUE",
  "CREATE CONSTRAINT auth_session_id_unique IF NOT EXISTS FOR (s:AuthSession) REQUIRE s.id IS UNIQUE",
  "CREATE CONSTRAINT rate_limit_counter_key_unique IF NOT EXISTS FOR (c:RateLimitCounter) REQUIRE c.key IS UNIQUE",
  "CREATE CONSTRAINT patient_id_unique IF NOT EXISTS FOR (p:Patient) REQUIRE p.id IS UNIQUE",
  "CREATE CONSTRAINT allergen_id_unique IF NOT EXISTS FOR (a:Allergen) REQUIRE a.id IS UNIQUE",
  "CREATE CONSTRAINT disease_id_unique IF NOT EXISTS FOR (d:Disease) REQUIRE d.id IS UNIQUE",
  "CREATE CONSTRAINT interaction_id_unique IF NOT EXISTS FOR ()-[r:INTERACTS_WITH]-() REQUIRE r.id IS UNIQUE",
  "CREATE CONSTRAINT allergy_link_id_unique IF NOT EXISTS FOR ()-[r:CONTAINS_ALLERGEN]-() REQUIRE r.id IS UNIQUE",
  "CREATE CONSTRAINT contraindication_id_unique IF NOT EXISTS FOR ()-[r:CONTRAINDICATED_FOR]-() REQUIRE r.id IS UNIQUE",
  "CREATE CONSTRAINT query_log_entry_id_unique IF NOT EXISTS FOR (q:QueryLogEntry) REQUIRE q.id IS UNIQUE",
  "CREATE CONSTRAINT import_job_id_unique IF NOT EXISTS FOR (j:ImportJob) REQUIRE j.id IS UNIQUE",
  "CREATE CONSTRAINT chat_session_id_unique IF NOT EXISTS FOR (s:ChatSession) REQUIRE s.id IS UNIQUE",
  "CREATE CONSTRAINT chat_message_id_unique IF NOT EXISTS FOR (m:ChatMessage) REQUIRE m.id IS UNIQUE",
];

/**
 * Users created before case-insensitive usernames have no `usernameLower`;
 * fill it in so they can still log in. Idempotent.
 */
const BACKFILL_USERNAME_LOWER = "MATCH (u:User) WHERE u.usernameLower IS NULL SET u.usernameLower = toLower(u.username) RETURN count(u) AS updated";

/**
 * Applies the backfill and every constraint, collecting failures instead of
 * stopping at the first one. The usernameLower constraint fails if two
 * existing accounts differ only by case; that's reported so an admin can
 * rename one, and login still works because lookups use usernameLower.
 */
export async function ensureSchema(log: (line: string) => void = () => {}): Promise<string[]> {
  const failures: string[] = [];
  const session = getSession();
  try {
    const backfill = await session.run(BACKFILL_USERNAME_LOWER);
    const updated = backfill.records[0]?.get("updated");
    log(`Backfilled usernameLower on ${typeof updated === "number" ? updated : updated?.toNumber?.() ?? 0} user(s).`);
    for (const statement of CONSTRAINTS) {
      try {
        await session.run(statement);
        log(`Applied: ${statement}`);
      } catch (err) {
        failures.push(`${statement} -> ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
      }
    }
  } finally {
    await session.close();
  }
  return failures;
}

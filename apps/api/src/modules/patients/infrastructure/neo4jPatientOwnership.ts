import { getSession } from "../../../db/neo4jClient.js";

/**
 * A Patient profile belongs to a user only through that user's chat session
 * (`createSession` provisions one Patient per ChatSession — see
 * chat-sessions/application/useCases.ts):
 *   (:User)-[:OWNS]->(:ChatSession)-[:HAS_PROFILE]->(:Patient)
 *
 * Used by routes that accept a caller-supplied `patientId` (risk-check, risk
 * detail) so one user can't read another user's medications/allergies/
 * conditions by guessing or replaying a patient id (IDOR).
 */
export class Neo4jPatientOwnership {
  async isOwnedBy(patientId: string, userId: string): Promise<boolean> {
    const session = getSession();
    try {
      const result = await session.run(
        `MATCH (:User {id: $userId})-[:OWNS]->(:ChatSession)-[:HAS_PROFILE]->(p:Patient {id: $patientId})
         RETURN count(p) > 0 AS owned`,
        { userId, patientId }
      );
      return result.records[0]?.get("owned") === true;
    } finally {
      await session.close();
    }
  }
}

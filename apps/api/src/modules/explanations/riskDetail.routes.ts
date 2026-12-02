import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { allergyLinkRepository } from "../allergy-links/allergyLink.routes.js";
import { contraindicationRepository } from "../contraindications/contraindication.routes.js";
import { interactionRepository } from "../interactions/interaction.routes.js";
import { Neo4jPatientOwnership } from "../patients/infrastructure/neo4jPatientOwnership.js";
import { RiskNotFoundError } from "./application/ports.js";
import { getRiskDetail } from "./application/useCases.js";
import { Neo4jPatientLookup } from "./infrastructure/neo4jPatientLookup.js";

const patients = new Neo4jPatientLookup();
const patientOwnership = new Neo4jPatientOwnership();

export const riskDetailRouter = Router();
riskDetailRouter.use(requireAuth);

riskDetailRouter.get("/:riskId", asyncHandler(async (req, res) => {
  const patientId = typeof req.query.patientId === "string" && req.query.patientId ? req.query.patientId : undefined;
  // Including a patient adds that patient's own medications to the path — only
  // allowed for the patient's owner (or an admin). Answer 404, not 403, so the
  // response doesn't confirm that someone else's patient id exists.
  if (patientId && req.user!.role !== "admin" && !(await patientOwnership.isOwnedBy(patientId, req.user!.sub))) {
    return res.status(404).json({ error: { code: "PATIENT_NOT_FOUND", message: "Patient not found." } });
  }
  try {
    const detail = await getRiskDetail(req.params.riskId, patientId, {
      interactions: interactionRepository,
      allergyLinks: allergyLinkRepository,
      contraindications: contraindicationRepository,
      patients,
    });
    res.status(200).json(detail);
  } catch (err) {
    if (err instanceof RiskNotFoundError) {
      return res.status(404).json({ error: { code: "RISK_NOT_FOUND", message: err.message } });
    }
    throw err;
  }
}));

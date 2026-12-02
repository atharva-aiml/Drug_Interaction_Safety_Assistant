import cors from "cors";
import express from "express";
import helmet from "helmet";
import multer from "multer";
import { v4 as uuid } from "uuid";
import { asyncHandler } from "./lib/asyncHandler.js";
import { apiLimiter } from "./lib/rateLimits.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { drugRouter } from "./modules/drugs/drug.routes.js";
import { allergenRouter } from "./modules/allergens/allergen.routes.js";
import { diseaseRouter } from "./modules/diseases/disease.routes.js";
import { patientRouter } from "./modules/patients/patient.routes.js";
import { interactionRouter } from "./modules/interactions/interaction.routes.js";
import { allergyLinkRouter } from "./modules/allergy-links/allergyLink.routes.js";
import { contraindicationRouter } from "./modules/contraindications/contraindication.routes.js";
import { riskCheckRouter } from "./modules/risk-check/riskCheck.routes.js";
import { riskDetailRouter } from "./modules/explanations/riskDetail.routes.js";
import { queryLogRouter } from "./modules/query-log/queryLog.routes.js";
import { dataImportRouter } from "./modules/data-import/dataImport.routes.js";
import { chatSessionRouter } from "./modules/chat-sessions/chatSession.routes.js";
import { prescriptionRouter } from "./modules/prescription/prescription.routes.js";
import { getDriver } from "./db/neo4jClient.js";
import { config } from "./config.js";

export const app = express();

app.disable("x-powered-by");

// Cloud Run sits behind Google's front end; trust exactly that many hops of
// X-Forwarded-* (see config.trustProxyHops) so req.ip is the real client and
// can't be spoofed via a client-supplied X-Forwarded-For.
app.set("trust proxy", config.trustProxyHops);

// Security headers (HSTS, nosniff, frame-ancestors 'none', a locked-down CSP —
// this API only ever returns JSON/NDJSON, never HTML — etc.).
app.use(helmet());

// Force HTTPS. Cloud Run's *.run.app already redirects plain HTTP at the edge;
// this is defense in depth for any other ingress. Only acts when the proxy
// explicitly reports the original request was http — direct health probes
// carry no X-Forwarded-Proto and are left alone.
app.use((req, res, next) => {
  const forwardedProto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
  if (config.isProduction && forwardedProto === "http") {
    return res.redirect(308, `https://${req.headers.host}${req.originalUrl}`);
  }
  next();
});

// The web app authenticates with an HttpOnly cookie, which the browser only
// sends cross-origin when CORS allows credentials — and credentials may only
// be allowed for named origins:
// - CORS_ORIGINS set: exactly those origins, with credentials.
// - unset in dev: reflect the caller's origin (localhost:5173), with credentials.
// - unset in production: any origin but NO credentials (logged as a [security]
//   warning in config.ts). The web app then falls back to an in-memory bearer
//   token, so it keeps working until CORS_ORIGINS is set.
app.use(
  cors(
    config.corsOrigins.length > 0
      ? {
          credentials: true,
          origin: (origin, callback) => {
            // No Origin header = non-browser caller (curl, health checks) — CORS doesn't apply.
            callback(null, !origin || config.corsOrigins.includes(origin.replace(/\/+$/, "")));
          },
        }
      : config.isProduction
        ? undefined
        : { credentials: true, origin: true }
  )
);
app.use(express.json({ limit: "100kb" }));

app.use("/api/v1", apiLimiter);

app.get("/api/v1/health", asyncHandler(async (_req, res) => {
  try {
    await getDriver().verifyConnectivity();
    res.status(200).json({ status: "ok", graphDb: "ok" });
  } catch {
    res.status(503).json({ status: "degraded", graphDb: "unreachable" });
  }
}));

app.use("/api/v1/auth", authRouter);
app.use("/api/v1/drugs", drugRouter);
app.use("/api/v1/allergens", allergenRouter);
app.use("/api/v1/diseases", diseaseRouter);
app.use("/api/v1/patients", patientRouter);
app.use("/api/v1/interactions", interactionRouter);
app.use("/api/v1/drug-allergens", allergyLinkRouter);
app.use("/api/v1/contraindications", contraindicationRouter);
app.use("/api/v1/risk-check", riskCheckRouter);
app.use("/api/v1/risks", riskDetailRouter);
app.use("/api/v1/query-log", queryLogRouter);
app.use("/api/v1/admin/import", dataImportRouter);
app.use("/api/v1/chat-sessions", chatSessionRouter);
app.use("/api/v1/prescription", prescriptionRouter);

// JSON 404 instead of Express's default HTML page.
app.use((_req, res) => {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found." } });
});

/** body-parser/http-errors mark client-caused errors (bad JSON, body too large) with a 4xx `status` and `expose: true`. */
function clientHttpError(err: unknown): { status: number; type?: string } | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const { status, expose, type } = err as { status?: unknown; expose?: unknown; type?: unknown };
  if (typeof status === "number" && status >= 400 && status < 500 && expose === true) {
    return { status, type: typeof type === "string" ? type : undefined };
  }
  return undefined;
}

// System Architecture §7: "Unhandled exceptions are logged server-side with a
// correlation ID that is also returned to the client... so a failure reported
// by a user can be traced in logs without exposing internals." This was
// documented but never actually implemented until the V1.0 hardening pass —
// found and fixed here, not just noted.
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  // A streaming (NDJSON) response that already started can't switch to a JSON
  // error — let Express close the connection.
  if (res.headersSent) return next(err);

  // Client mistakes are 4xx, not 500s — and never echo internal error text.
  if (err instanceof multer.MulterError) {
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return res.status(status).json({
      error: { code: "INVALID_UPLOAD", message: err.code === "LIMIT_FILE_SIZE" ? "The uploaded file is too large." : "Invalid file upload." },
    });
  }
  const clientError = clientHttpError(err);
  if (clientError) {
    const tooLarge = clientError.status === 413;
    return res.status(clientError.status).json({
      error: {
        code: tooLarge ? "PAYLOAD_TOO_LARGE" : clientError.type === "entity.parse.failed" ? "INVALID_JSON" : "BAD_REQUEST",
        message: tooLarge ? "Request body is too large." : clientError.type === "entity.parse.failed" ? "Request body is not valid JSON." : "Bad request.",
      },
    });
  }

  const correlationId = uuid();
  console.error(`[${correlationId}]`, err);
  res.status(500).json({
    error: { code: "INTERNAL_ERROR", message: "Unexpected server error.", correlationId },
  });
});

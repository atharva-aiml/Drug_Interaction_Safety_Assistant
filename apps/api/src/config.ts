import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

/** Parse a comma-separated key list, trimming whitespace and dropping blanks. */
function parseKeys(raw: string): string[] {
  const keys = raw
    .split(",")
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
  if (keys.length === 0) {
    throw new Error("GROQ_API_KEYS is set but contains no usable keys");
  }
  return keys;
}

/** Comma-separated list → trimmed, non-empty entries (trailing slashes dropped for origin matching). */
function parseList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter((s) => s.length > 0);
}

/**
 * HS256 is only as strong as its secret: a short/guessable JWT_SECRET lets anyone
 * forge tokens — including `role: "admin"` ones. Refuse to boot rather than run
 * with one. (On Cloud Run a revision that fails to start never receives traffic,
 * so this fails safe: the previous revision keeps serving.)
 */
function requiredSecret(name: string, minLength: number): string {
  const value = required(name);
  if (value.length < minLength) {
    throw new Error(`${name} must be at least ${minLength} characters (got ${value.length}). Generate one with: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`);
  }
  return value;
}

const isProduction = process.env.NODE_ENV === "production";

export const config = {
  isProduction,
  // Cloud Run injects PORT (8080); local dev defaults to 4000.
  port: Number(process.env.PORT ?? 4000),
  // How many reverse-proxy hops sit in front of the app. Cloud Run (direct
  // *.run.app ingress) is exactly 1: Google's front end appends the real client
  // IP as the LAST X-Forwarded-For entry. Trusting more hops than really exist
  // (or `true`, which trusts all of them) lets a client spoof its IP via its own
  // X-Forwarded-For header and dodge the per-IP rate limits. Bump this only if
  // another proxy (e.g. an external HTTPS load balancer) is added in front.
  trustProxyHops: Number(process.env.TRUST_PROXY_HOPS ?? 1),
  // Browser origins allowed to call the API (e.g. the Vercel URL). Unset/empty
  // allows any origin — fine for local dev, set it explicitly in production.
  corsOrigins: parseList(process.env.CORS_ORIGINS),
  // Boot-time seed of an empty catalog. Disable in production (AUTO_SEED=false)
  // and seed once via `pnpm db:seed` instead: several Cloud Run instances
  // cold-starting together against an empty DB could each run the
  // non-idempotent relationship seed and create duplicate edges.
  autoSeed: process.env.AUTO_SEED !== "false",
  neo4jUri: required("NEO4J_URI"),
  neo4jUser: required("NEO4J_USER"),
  neo4jPassword: required("NEO4J_PASSWORD"),
  jwtSecret: requiredSecret("JWT_SECRET", 32),
  // Groq (OpenAI-compatible) free-tier keys. Multiple keys can be supplied
  // comma-separated so the adapter can rotate past a rate-limited key — the
  // free tier's per-key request/token limits are the main constraint here.
  groqApiKeys: parseKeys(required("GROQ_API_KEYS")),
  // Free-tier Groq models. gpt-oss-120b is a strong general model for answer
  // composition; override via GROQ_MODEL if the free-tier lineup changes.
  openaiModel: process.env.GROQ_MODEL ?? "openai/gpt-oss-120b",
  // Entity extraction is a narrow classification task, not open-ended
  // generation — default it to the smaller/faster gpt-oss-20b.
  openaiExtractionModel: process.env.GROQ_EXTRACTION_MODEL ?? "openai/gpt-oss-20b",
};

if (!Number.isInteger(config.trustProxyHops) || config.trustProxyHops < 0) {
  throw new Error(`TRUST_PROXY_HOPS must be a non-negative integer (got "${process.env.TRUST_PROXY_HOPS}").`);
}

// Loud boot-time warnings for production misconfigurations that don't warrant
// refusing to start (they'd break a currently-working deploy), but should be fixed.
if (isProduction) {
  if (config.corsOrigins.length === 0) {
    console.warn("[security] CORS_ORIGINS is not set — the API accepts browser requests from ANY origin. Set it to your web app's URL (e.g. https://your-app.vercel.app).");
  }
  if (!/^(neo4j|bolt)\+(s|ssc):\/\//.test(config.neo4jUri)) {
    console.warn("[security] NEO4J_URI does not use an encrypted scheme (neo4j+s:// or bolt+s://) — database traffic, including credentials, is unencrypted.");
  }
}


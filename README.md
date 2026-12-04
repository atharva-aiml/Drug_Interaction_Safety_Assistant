# DISA — Drug Interaction Safety Assistant

**A graph-powered, explainable medication-safety assistant.** DISA models drugs, allergens, conditions and patient medication profiles as a Neo4j graph, detects drug–drug interactions, allergy conflicts and contraindications through real graph traversals, and explains every flagged risk as the exact path that produced it. A conversational interface (typed, dictated, form-based or uploaded as a prescription PDF) sits on top. An LLM writes the answers, but it only ever receives facts the graph has already verified.

![TypeScript](https://img.shields.io/badge/TypeScript-5.5-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-26_LTS-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![Neo4j](https://img.shields.io/badge/Neo4j-5.24-4581C3?logo=neo4j&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![Vitest](https://img.shields.io/badge/tested_with-Vitest-6E9F18?logo=vitest&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white)

> [!IMPORTANT]
> **DISA is a demonstration and decision-support project, not a medical device.** It does not diagnose, prescribe, or replace professional medical judgment. Results depend entirely on the completeness of the underlying dataset, which is synthetic or publicly derived. Never enter real patient-identifiable information.

---

## Table of Contents

- [Why a Graph?](#why-a-graph)
- [Features](#features)
- [How It Works](#how-it-works)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Graph Data Model](#graph-data-model)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [Available Scripts](#available-scripts)
- [API Overview](#api-overview)
- [Security](#security)
- [Testing](#testing)
- [Deployment](#deployment)
- [Project Structure](#project-structure)
- [Documentation](#documentation)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

---

## Why a Graph?

A question like *"Is any drug this patient takes dangerous, given their other medications, allergies and conditions, and why?"* takes several joins across separate tables in a relational system, and the reasoning behind a flagged risk is hard to reconstruct afterwards.

In DISA, patients, drugs, allergens and diseases are **nodes**, and their clinical relationships are **edges** that carry a severity. Multi-hop risk detection is a native traversal, and each result comes with the path that produced it:

```
(Patient)-[:TAKES]->(Warfarin)-[:INTERACTS_WITH {severity: "severe"}]-(Aspirin)<-[:TAKES]-(Patient)
```

That path is what the risk graph view draws and what the natural-language explanation is generated from.

---

## Features

### Risk detection
- **Drug–drug interactions** across a patient's whole regimen, not just a newly added drug.
- **Drug–allergy conflicts** through the allergens each drug contains (`CONTAINS_ALLERGEN`).
- **Drug–disease contraindications** against the patient's conditions (`CONTRAINDICATED_FOR`).
- **Four-level severity** on every risk (`minor` · `moderate` · `severe` · `contraindicated`), enforced at the schema level and sorted most severe first.
- **Incremental recheck logic:** a use case can check a newly added drug only against the existing set, without a full pairwise re-scan.

### Explainability
- **Every risk has a traversal path.** The explanation service builds the path from the graph and generates text from it only. A grounding check (`assertGroundedInPath`) proves that the explanation asserts nothing the path doesn't contain.
- **Interactive risk graph** (Cytoscape.js) for any flagged risk, showing the patient and the drugs, allergens and conditions involved.
- **Exportable report:** risk results can be downloaded as a natural-language PDF report, which is checked against the original risk data before it is written.

### Conversational assistant
- **Four input modes that share one pipeline:**
  1. Free-text chat
  2. Voice dictation (Web Speech API, sends automatically after a 3-second pause)
  3. A structured medications / allergies / conditions form
  4. **Prescription PDF upload.** Text is extracted with `pdfjs-dist`, an LLM pulls out the medication names, and the result is fed into the same chat pipeline.
- **Grounded answers.** An LLM (Groq, OpenAI-compatible) composes the reply, but it only receives the risk facts returned by the real Cypher risk check. Each answer is tagged *"Checked against your data"* or *"General information"*.
- **Intake gate.** Before drawing any conclusion, the assistant collects medications, allergies and conditions, and re-asks only for the categories still missing.
- **Safe entity resolution.** Only exact catalog matches resolve automatically. Fuzzy or ambiguous names trigger a confirmation or a choice between candidates, never a silent guess.
- **Built-in safety:**
  - Emergency-symptom escalation is checked deterministically before any LLM call.
  - A medical disclaimer stays visible on every chat screen.
  - Notices appear when a user mentions dosages or medications for someone else.
- **Chat features:** streaming responses with a stop button, message regeneration and editing, conversation memory with automatic history summarization, LLM-generated session titles, session pin/rename/search/delete, and paginated history.
- **Safe rendering.** Markdown is rendered without raw HTML or images, and links are shown as plain text.

### Data and administration
- **Bulk CSV import** of drugs and their interaction, allergen and contraindication edges, run as an asynchronous job with progress you can poll. Every row is scanned for PII before validation, and each rejected row comes with a specific reason.
- **Query log** that records every risk check along with a severity summary, which is recomputed from the stored results rather than trusted as written.
- **Automatic seeding** of a synthetic demo catalog on first boot, for local development.

---

## How It Works

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant W as Web (React)
    participant C as Chat Session Service
    participant A as Assistant Orchestrator
    participant L as LLM (Groq)
    participant R as Risk Query Engine
    participant E as Explanation Service
    participant G as Neo4j

    U->>W: "I take warfarin and aspirin"
    W->>C: POST /chat-sessions/:id/messages
    C->>A: runTurn(text, history, profile)
    A->>A: Emergency check (deterministic)
    A->>L: Extract entities (untrusted input)
    A->>G: Resolve names against catalog
    A->>R: checkRisks(patientId)
    R->>G: Cypher traversals
    A->>E: Build path + explanation
    E->>G: Read entity / edge detail
    A->>L: Compose answer from grounded facts only
    A-->>C: Answer + risks + Cypher used
    C->>G: Persist messages
    C-->>W: Streamed NDJSON response
```

The LLM is used for two narrow jobs: extracting entity names from text and writing prose. It never queries the graph, and it never decides which risks exist.

---

## Architecture

![DISA system architecture: client input modes, the API's seven-step assistant orchestrator, and the Groq LLM and Neo4j graph it relies on](portfolio/disa-architecture.jpg)

Each chat turn passes through seven steps. Deterministic code handles the safety guard, name resolution and the intake gate. The LLM (purple in the diagram) only extracts entities and rephrases answers. The graph (green) is the only source of risk facts.

<details>
<summary><b>Detailed architecture diagram</b> (modules, graph schema and integrity rules)</summary>
<br/>

![DISA detailed system architecture: client rendering, API modules, LLM usage, and the Neo4j clinical graph and app-state schema](portfolio/disa-architecture-detailed.jpg)

</details>

**Design principles**

- **One-way data flow:** `route → auth middleware → module → repository → Neo4j`.
- **Clean, layered modules.** Every module that owns a business rule is split into:
  - `domain/`: pure functions with no I/O
  - `application/`: use cases that depend only on port interfaces
  - `infrastructure/`: the Neo4j and Groq adapters

  Only infrastructure code imports `neo4j-driver`. This lets the business rules be unit-tested without a database.
- **Single risk pipeline.** Every input mode (chat, dictation, form, PDF) ends at the same `checkRisks` use case, so there is only one Cypher path to keep correct.
- **Shared types.** `@disa/shared-types` holds the request and response contracts used by both the web app and the API.

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | React 18, TypeScript, Vite 6, Cytoscape.js (graph view), jsPDF (report export), react-markdown (sanitized), Web Speech API |
| **Backend** | Node.js 26, Express 4, TypeScript (run with `tsx`), Multer, pdfjs-dist, csv-parse |
| **Database** | Neo4j 5.24 (Community locally, AuraDB Free in production) |
| **AI** | Groq (OpenAI-compatible API): `openai/gpt-oss-120b` for answers, `openai/gpt-oss-20b` for extraction, with rotation across multiple API keys |
| **Auth & security** | bcrypt, JWT (HS256, database-backed sessions), HttpOnly partitioned cookies, Helmet, express-rate-limit with a Neo4j-backed store |
| **Testing** | Vitest |
| **Tooling** | pnpm workspaces (monorepo), Docker, Docker Compose |
| **Hosting** | Vercel (web), Google Cloud Run (API), Neo4j AuraDB (database), GitHub Actions (Aura keep-alive) |

---

## Graph Data Model

```mermaid
erDiagram
    USER ||--o{ CHAT_SESSION : OWNS
    USER ||--o{ AUTH_SESSION : HAS_AUTH_SESSION
    CHAT_SESSION ||--o{ CHAT_MESSAGE : HAS_MESSAGE
    CHAT_SESSION ||--|| PATIENT : HAS_PROFILE
    PATIENT }o--o{ DRUG : TAKES
    PATIENT }o--o{ ALLERGEN : HAS_ALLERGY
    PATIENT }o--o{ DISEASE : HAS_CONDITION
    DRUG }o--o{ DRUG : "INTERACTS_WITH (severity, riskDescription, tip)"
    DRUG }o--o{ DISEASE : "CONTRAINDICATED_FOR (severity)"
    DRUG }o--o{ ALLERGEN : "CONTAINS_ALLERGEN (severity)"
    DRUG }o--o{ SIDE_EFFECT : HAS_SIDE_EFFECT
    QUERY_LOG_ENTRY }o--o| PATIENT : REFERENCED
```

**Rules enforced in the domain layer and the database schema:**
- `INTERACTS_WITH`, `CONTRAINDICATED_FOR` and `CONTAINS_ALLERGEN` cannot exist without a `severity`.
- A relationship can never create its endpoint nodes implicitly. Both nodes must already exist.
- A patient profile cannot reference a drug, allergen or condition that doesn't exist.
- Patients and drugs are soft-deleted, so historical query-log entries still resolve.

---

## Getting Started

### Prerequisites

| Tool | Version |
|------|---------|
| [Node.js](https://nodejs.org/) | 24 or later (26 LTS recommended) |
| [pnpm](https://pnpm.io/) | 9.15.9 (see `packageManager` in `package.json`) |
| [Docker](https://www.docker.com/) | For the local Neo4j instance |
| [Groq API key](https://console.groq.com/) | Free tier works |

> [!WARNING]
> **Use pnpm, not npm or yarn.** `@disa/shared-types` is linked with the `workspace:*` protocol. npm silently copies the package instead of linking it, which lets the API and UI types drift apart.

### 1. Clone and install

```bash
git clone https://github.com/atharva-aiml/Drug_Interaction_Safety_Assistant.git
cd Drug_Interaction_Safety_Assistant
pnpm install
```

### 2. Start Neo4j

```bash
docker compose up -d neo4j
```

The Neo4j Browser is available at <http://localhost:7474>, and Bolt at `bolt://localhost:7687`. The ports are bound to `127.0.0.1` only.

### 3. Configure the API

Create `apps/api/.env`:

```dotenv
PORT=4000
NEO4J_URI=bolt://localhost:7687
NEO4J_USER=neo4j
NEO4J_PASSWORD=localdevpassword123
JWT_SECRET=<at least 32 random characters>
GROQ_API_KEYS=<key1>,<key2>
```

Generate a strong `JWT_SECRET` with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

### 4. Create the schema and seed the demo catalog

```bash
pnpm db:migrate
pnpm db:seed
```

> The API also creates the schema and seeds an empty database on boot, unless `AUTO_SEED=false`.

### 5. Run

```bash
pnpm dev
```

| Service | URL |
|---------|-----|
| Web app | <http://localhost:5173> |
| API | <http://localhost:4000/api/v1> |
| Health check | <http://localhost:4000/api/v1/health> |

Register an account in the web app and start a chat. For example: *"I'm taking warfarin and aspirin, and I'm allergic to penicillin."*

---

## Configuration

### API (`apps/api/.env`)

| Variable | Required | Default | Description |
|----------|:-------:|---------|-------------|
| `NEO4J_URI` | ✅ | — | `bolt://localhost:7687` locally; `neo4j+s://…` for AuraDB |
| `NEO4J_USER` | ✅ | — | Neo4j username |
| `NEO4J_PASSWORD` | ✅ | — | Neo4j password |
| `JWT_SECRET` | ✅ | — | At least 32 characters. The API refuses to boot with a shorter secret |
| `GROQ_API_KEYS` | ✅ | — | Comma-separated Groq keys. The API rotates past keys that hit their rate limit |
| `PORT` | | `4000` | Cloud Run injects `8080` |
| `GROQ_MODEL` | | `openai/gpt-oss-120b` | Model that composes answers |
| `GROQ_EXTRACTION_MODEL` | | `openai/gpt-oss-20b` | Model that extracts entities and medication names |
| `CORS_ORIGINS` | prod | *(any origin)* | Comma-separated web origins. **Required in production for cookie login** |
| `AUTO_SEED` | | `true` | Set to `false` in production and seed once manually |
| `TRUST_PROXY_HOPS` | | `1` | Number of reverse proxies in front of the API (Cloud Run = 1) |
| `NODE_ENV` | | — | `production` enables secure cookies, HTTPS redirect and security warnings |

### Web (`apps/web/.env`)

| Variable | Description |
|----------|-------------|
| `VITE_API_BASE_URL` | API origin **without** `/api/v1`. Leave it unset locally to use `http://localhost:4000`. It is inlined at build time and also feeds the production Content Security Policy's `connect-src`. |

---

## Available Scripts

Run from the repository root:

| Command | Description |
|---------|-------------|
| `pnpm dev` | Start the API and web dev servers in parallel |
| `pnpm dev:api` / `pnpm dev:web` | Start one dev server |
| `pnpm test` | Run all Vitest suites across the workspace |
| `pnpm typecheck` | Type-check every package |
| `pnpm db:migrate` | Apply Neo4j constraints and indexes |
| `pnpm db:seed` | Seed the synthetic demo catalog |
| `pnpm --filter web build` | Build the web app for production |

---

## API Overview

All routes are prefixed with `/api/v1`. Cookie-authenticated write requests must send the `X-DISA-Client` header (CSRF protection).

| Area | Endpoints | Access |
|------|-----------|--------|
| **Health** | `GET /health` | Public |
| **Auth** | `POST /auth/register`, `POST /auth/login`, `GET /auth/session`, `POST /auth/logout` | Public / user |
| **Chat** | `POST·GET /chat-sessions`, `GET·PATCH·DELETE /chat-sessions/:id`, `PATCH /chat-sessions/:id/pin`, `POST /chat-sessions/:id/messages` *(NDJSON stream)*, `POST /chat-sessions/:id/regenerate`, `POST /chat-sessions/:id/messages/:messageId/edit`, `PATCH /chat-sessions/:id/messages/:messageId/activate` | Owner only |
| **Prescription** | `POST /prescription/parse` *(multipart PDF)* | User |
| **Risk** | `POST /risk-check`, `GET /risks/:riskId` | User (own patients only) |
| **Catalog (read)** | `GET /drugs`, `GET /allergens`, `GET /diseases` | User |
| **Catalog (write)** | `POST·PUT·DELETE /drugs`, `POST /allergens`, `POST /diseases`, `POST /interactions`, `POST /drug-allergens`, `POST /contraindications` | Admin |
| **Admin** | `/patients`, `GET /query-log`, `POST /admin/import`, `GET /admin/import/:jobId` | Admin |

Errors use a consistent format: `{ "error": { "code", "message", "correlationId"? } }`. Unexpected failures return a `correlationId` that matches the server log entry, without exposing internal details.

---

## Security

DISA went through a dedicated security hardening pass. Highlights:

- **Database-backed sessions.** Each login creates an `AuthSession` node, and a JWT (HS256 only, with `iss`, `aud`, `exp` and `sid` required) is accepted only while its session still exists. Logout, demotion and account deletion therefore take effect on the next request. The user's role is always read from the database, not from the token.
- **HttpOnly cookies.** In production they are `Secure; SameSite=None; Partitioned` (CHIPS), with a CSRF header check. The token is never written to browser storage.
- **Rate limiting backed by Neo4j,** so the limits hold across Cloud Run instances:
  - Registration: 5 per hour per IP.
  - Login: per-IP and per-username failure limits, with an OWASP device cookie so an attacker can't lock a user out of a browser they've already logged in from.
  - LLM-triggering routes: 20 per minute per user.
  - Rate-limit keys are stored as SHA-256 hashes, so no raw IP addresses or usernames are kept.
- **Authorization:**
  - Chat sessions are owner-only.
  - Patient IDs must belong to one of the caller's own sessions. Otherwise the API answers 404, so other users' IDs aren't confirmed to exist.
  - All catalog writes and imports are admin-only.
  - There is no admin sign-up path. Accounts are promoted directly in the database.
- **LLM hardening.** Every system prompt marks user input as untrusted, prescription text is wrapped in delimiters, and LLM output is filtered by length and shape before use.
- **Upload safety.** Only PDF prescriptions and CSV imports are accepted, with size limits. CSV imports are scanned for PII before any other processing.
- **Hardened headers.** Helmet on the API; HSTS, a CSP and a strict Permissions-Policy on the web app; HTTPS enforced in production.

Found a vulnerability? Please report it privately to the maintainer instead of opening a public issue.

---

## Testing

```bash
pnpm test        # all unit tests (API + web)
pnpm typecheck   # strict TypeScript across the workspace
```

- **Domain tests** cover the pure business rules: severity validation, path grounding, emergency detection, entity resolution, PII scanning and more.
- **Application tests** run the use cases against hand-written in-memory fakes of the repository ports, so the suite needs no database or network.
- **Web tests** cover graph-element mapping, severity ordering, report export, NDJSON stream parsing, dictation timing and sanitized markdown rendering.

The suite contains roughly 400 test cases in 42 test files.

> **Testing principle:** the graph database is never mocked for anything that exercises a traversal. Query correctness is the core of this project, and a mocked graph would only test the mock.

---

## Deployment

The project is deployed as **Vercel (web) + Google Cloud Run (API) + Neo4j AuraDB Free**.

**API on Cloud Run.** Build the image from the **repository root**, because it needs the workspace lockfile and `packages/shared-types`:

```bash
# Local Docker
docker build -f apps/api/Dockerfile -t disa-api .

# Or Cloud Build
gcloud builds submit --config cloudbuild.yaml \
  --substitutions=_IMAGE=REGION-docker.pkg.dev/PROJECT/REPO/disa-api:TAG .
```

Set the environment variables listed under [Configuration](#configuration), including `CORS_ORIGINS`, `AUTO_SEED=false` and a `neo4j+s://` URI. If you use bulk import in production, deploy with `--no-cpu-throttling`, because the import worker runs after the HTTP response returns.

**Database.** Seed AuraDB once from a machine pointed at it:

```bash
pnpm db:migrate && pnpm db:seed
```

**Web on Vercel.** Set the project root to `apps/web` and set `VITE_API_BASE_URL` to the Cloud Run URL. `vercel.json` handles SPA rewrites and security headers.

**Keep-alive.** Aura Free pauses after a period of inactivity. `.github/workflows/aura-keepalive.yml` runs a daily `RETURN 1` query and needs the `NEO4J_URI`, `NEO4J_USER` and `NEO4J_PASSWORD` repository secrets.

---

## Project Structure

```
.
├── apps/
│   ├── api/                      # Express + Neo4j backend
│   │   ├── Dockerfile
│   │   └── src/
│   │       ├── app.ts            # Middleware, routing, error handling
│   │       ├── config.ts         # Validated environment config
│   │       ├── db/               # Neo4j client, schema/migrations, seed data
│   │       ├── lib/              # asyncHandler, cookies, rate limits
│   │       └── modules/
│   │           ├── auth/               # Registration, login, sessions, roles
│   │           ├── drugs/ allergens/ diseases/   # Reference catalog
│   │           ├── patients/           # Patient medication profiles
│   │           ├── interactions/       # Drug–drug risk rules
│   │           ├── allergy-links/      # Drug–allergen risk rules
│   │           ├── contraindications/  # Drug–disease risk rules
│   │           ├── risk-check/         # Orchestrates all three risk types
│   │           ├── explanations/       # Risk paths + grounded explanations
│   │           ├── assistant/          # NL orchestrator (LLM adapter, safety rules)
│   │           ├── chat-sessions/      # Sessions, messages, history summarization
│   │           ├── prescription/       # PDF → medication names → chat
│   │           ├── query-log/          # Audit log of risk checks
│   │           └── data-import/        # Async CSV bulk import
│   └── web/                      # React SPA
│       ├── vercel.json
│       └── src/
│           ├── api.ts            # The only module that calls the backend
│           ├── components/       # Chat page, composer, sidebar, graph view…
│           ├── chat/             # Streaming, dictation, session grouping/search
│           ├── graph/            # Risk → Cytoscape elements
│           ├── risk/             # Severity ordering
│           └── export/           # PDF report export
├── packages/
│   └── shared-types/             # API contracts shared by web + api
├── demo-data/                    # Sample CSV for bulk import
├── design/                       # UI design explorations
├── docs/                         # Charter, requirements, architecture, build plan
├── portfolio/                    # Architecture diagrams and project write-up
├── docker-compose.yml            # Local Neo4j
└── cloudbuild.yaml               # Cloud Build config for the API image
```

---

## Documentation

The `docs/` folder holds the full project record:

| Document | Contents |
|----------|----------|
| [01 — Charter & Discovery](docs/01-charter-and-discovery.md) | Problem statement, target users, goals, scope |
| [02 — Requirements](docs/02-requirements.md) | Functional / non-functional requirements, business rules, acceptance criteria |
| [03 — UX & Product Design](docs/03-ux-product-design.md) | User journeys and screen inventory |
| [04 — Design System](docs/04-design-system.md) | Tokens, components, states |
| [05 — System Architecture](docs/05-system-architecture.md) | Components, graph schema, API, auth flow |
| [07 — Technology Decision Log](docs/07-technology-decision-log.md) | Why Neo4j, Cytoscape.js, and the other choices |
| [08 — Build Plan](docs/08-build-plan.md) | Versioned delivery log with verification notes |
| [v2 — Conversational Assistant](docs/v2-conversational-assistant/) | Requirements, UX and architecture for the chat interface |

---

## Roadmap

- [ ] **Multi-hop explorer:** free-form 3+ hop queries (e.g. patient → drug → side effect → interacting drug)
- [ ] **Cypher view:** show the exact Cypher query behind each answer in the UI
- [ ] **Quick-check popup:** check risks from explicit IDs without the chat flow
- [ ] **"Currently tracking" panel:** a live view of the profile collected in a session
- [ ] **Body diagram:** visualize affected body regions per condition
- [ ] HTTP integration tests against a disposable Neo4j instance, and Playwright end-to-end tests for the main user journeys

---

## Contributing

Contributions are welcome. Please:

1. Fork the repository and create a feature branch.
2. Follow the conventions in [`CLAUDE.md`](CLAUDE.md):
   - Use the layered module structure.
   - Import `neo4j-driver` only in `infrastructure/` code.
   - Wrap every async route handler in `asyncHandler`.
   - Keep node labels and relationship types exactly as defined in the architecture document.
3. Add tests for any new business rule.
4. Make sure `pnpm typecheck` and `pnpm test` pass.
5. Open a pull request that describes the change and how you verified it.

Use only obviously synthetic data in code, fixtures and seed files. **Never use real PII.**

---

## License

No license has been granted yet, so all rights are reserved by the author. Contact the maintainer for usage permissions.

---

<p align="center">
  Built with Neo4j, TypeScript and React · <a href="https://github.com/atharva-aiml">@atharva-aiml</a>
</p>

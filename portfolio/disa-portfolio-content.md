# DISA — Drug Interaction Safety Assistant

Checking whether a patient's medications clash with each other, their allergies, or their conditions usually means joining several separate tables, and most tools flag a risk without showing why. DISA answers that question in plain-English chat on top of a Neo4j knowledge graph, and every answer is traced back to a real graph path. Under load testing with 50,000 drugs and 500,000 interaction edges, a 20-medication risk check returned in 259.9 ms at p95, well inside the 2-second target.

## 01 · Problem statement

Medication-safety checks have to answer a question that spans several connections: *is any drug this patient takes dangerous, given their other drugs, their allergies, and their diagnosed conditions, and why?* Relational systems store drugs, interactions, allergens, and diseases in separate tables, so each check takes several joins, and the reasoning behind a flagged risk is hard to piece back together afterwards. The interaction checkers people actually use are either too generic, firing an alert on every co-prescription, or opaque, flagging a risk with no visible reason. Neither helps a clinician act quickly. The checkers are also form-driven, so a patient or caregiver can't just ask a question the way they would ask a pharmacist.

## 02 · Why the problem matters

- **Clinicians and pharmacists** pay in time and attention. Alerts that fire too often cause alert fatigue, and the real risks get dismissed along with the noise.
- **Patients** pay with their safety. A severe pair missed in a 10–20 drug regimen, such as Warfarin plus Aspirin (a bleeding risk), can cause real harm.
- **Clinical decision-support teams** pay in engineering cost. In a relational model, adding a new kind of relationship or answering a new multi-step question means schema changes and new query work.
- **AI tooling** adds a newer risk. A chatbot that answers drug questions from its own memory can invent interactions or miss real ones. In this domain, a confident wrong answer does more damage than no answer at all.

## 03 · Solution overview

DISA is a full-stack conversational safety assistant. A user describes their situation by typing, by voice, through a structured form, or by uploading a prescription PDF. An LLM turns that into structured entities: medications, allergies, conditions, and symptoms. DISA then matches each name against a real drug catalog, asking "did you mean…?" instead of guessing, and collects any missing allergies or conditions before drawing a conclusion. Three Cypher traversals in Neo4j then find drug–drug interactions, drug–allergen conflicts, and drug–disease contraindications. Each result comes with the exact node-and-edge path behind it, and the user can open that path as an interactive graph. Only at the end does a second LLM call turn the verified facts into a streamed, plain-English answer. The LLM never queries the database and is not allowed to add facts. Emergency symptoms such as "I can't breathe" skip the LLM entirely and get a fixed escalation message.

## 04 · System architecture

![DISA system architecture](disa-architecture.jpg)

- **Client:** React 18 single-page app on Vercel, with 4 input modes, streaming chat, severity-sorted risk cards, a Cytoscape.js path graph, and PDF/JSON export.
- **API:** Node 20 + Express on Google Cloud Run. Every chat turn runs through a 7-step pipeline: safety guards → LLM extraction → catalog matching → intake gate → graph traversals → path-based explanation → grounded answer composition.
- **Data:** Neo4j 5 (AuraDB) holds both the clinical graph and the app state (users, chat sessions, messages, query log).
- **LLM:** Groq-hosted `gpt-oss-20b` for extraction and `gpt-oss-120b` for answer writing, reached only from one module.

## 05 · Technology choices & reasoning

| Choice | Why | Rejected |
|---|---|---|
| **Neo4j 5 (graph DB) instead of a vector store** | The core question is about relationships, not similarity. Drug → interacts with → drug, and patient → takes → drug → contraindicated for → disease, are native traversals in a graph. Each result is an exact path that can be shown and checked. Similarity search returns "similar text", which isn't good enough for a safety claim. Before committing, I tested Neo4j hands-on: constraints, a write and read back, and uniqueness constraints on relationship properties in the free Community edition. | **RAG / vector store:** retrieved text can't prove a pair interacts. **Kùzu** (embedded): its npm package is deprecated and pulls in a dependency with a critical security advisory. |
| **Groq + open-weight gpt-oss models (20B extraction / 120B writing)** | The two tasks get two model sizes. Extraction is narrow, structured JSON, so the smaller model is faster and cheaper. Answer writing gets the larger model. Groq's low latency makes token streaming feel instant, and rotating between several API keys handles rate limits (429s). | One large model for everything (slower on the critical path). Template-only answers (the v1 approach): safe, but stiff and not conversational. |
| **Cytoscape.js for graph rendering** | In benchmarks it rendered a 50-node graph in ~93–189 ms with a non-physics layout. The install is 6 MB, and it's built for typed relationship graphs. | **vis-network:** an 81 MB install. **react-force-graph:** pulls a git+ssh dependency for VR features this project doesn't need. |
| **Express + TypeScript monorepo (pnpm)** | One shared types package keeps the API and UI contracts in sync at compile time. pnpm links it as a symlink, while npm silently duplicates it. | npm / Yarn workspaces |
| **pdfjs-dist for prescription PDFs** | It recovers from damaged PDF cross-reference tables, which are common in real-world prescriptions. | **pdf-parse:** bundles a 2017 pdf.js that crashed on a PDF with a single corrupted cross-reference entry. |
| **react-markdown** | It renders LLM output as React elements, so there's no `dangerouslySetInnerHTML` and no XSS risk to sanitise. | marked + DOMPurify |

## 06 · Challenges & trade-offs

- **Hallucination control (the central problem).** I treated the LLM as an untrusted rephrasing layer. It receives only the fact set the graph traversals already verified, and the explanation layer has a check (`assertGroundedInPath`) that rejects any claim not present on the traversed path. Each answer is tagged in the UI as either "Checked against your data" or "General information — not a personal check", so it's clear which statements are verified.
- **Safety vs. depending on an LLM.** Emergency escalation, the off-topic filter, the medical disclaimer, and yes/no clarification handling are all deterministic code. A safety message can't be lost because a model call timed out or got the call wrong.
- **Precision vs. convenience in name matching.** Silent fuzzy matching is convenient, but in this domain it's dangerous: "Aspirn" should never quietly become a different drug. Only an exact match resolves automatically. A close match triggers "Did you mean…?", and several close matches ask the user to choose.
- **Answering fast vs. answering correctly.** An early version answered as soon as a drug was named, before it knew about allergies or conditions. I added an intake gate: gather everything first, re-ask at most once, then conclude. That costs one extra turn but avoids conclusions drawn on half the picture.
- **LLM judgment reliability.** One combined "which categories did the user deny?" field kept over-generalising. "I have a penicillin allergy" was read as "no conditions", even with stricter prompts. Splitting it into three independent yes/no fields fixed it. The lesson: give the model one independent field per judgment.
- **Latency.** Catalog reads run in parallel with the extraction call, the smaller model handles extraction, and answers stream token by token with a Stop button. The server always saves a complete message, never a half-written claim.
- **Vector chunking doesn't apply.** There is no document chunking because the knowledge isn't stored as text. Each interaction is one graph edge with a severity, a risk description, and a mitigation tip. That way each fact is one complete edge in the graph and can't be split across chunks.

## 07 · Implementation details

- **Layered modules (domain → application → infrastructure).** Business rules are pure functions, use cases depend only on interfaces, and only the infrastructure layer imports the Neo4j driver. As a result, hundreds of unit tests exercise real business logic with no database, while every graph query is checked against a real Neo4j instance, never a mock.
- **Business rules live in the schema too.** Unique-id constraints cover nodes and relationships, a risk edge can't exist without a severity, and a patient profile can't reference a drug that doesn't exist. Drugs are soft-deleted, so the paths behind old answers still resolve.
- **One pipeline for all four input modes.** Typed, spoken, form, and PDF input all become the same chat message, so there's exactly one place where grounded risk logic runs. The PDF parser only extracts text and medication names; it never checks risks itself.
- **Streaming with safe persistence.** Turns stream to the browser as NDJSON. If the user presses Stop, the session still ends with a complete saved message (either the grounded answer or a fallback), never a truncated claim.
- **Data import pipeline.** CSV upload → PII screening (SSN/MRN-shaped values are rejected before any other check) → schema validation → an asynchronous job with progress you can poll → idempotent `MERGE`, so re-importing updates edges instead of duplicating them.
- **Every answer is auditable.** Each assistant message stores its risks, tips, and the Cypher query templates that produced it. The query log recomputes its severity tally from the stored risks instead of trusting a summary built separately.
- **Deployment.** Web on Vercel, API in Docker on Cloud Run (built from the monorepo root with Cloud Build), Neo4j AuraDB, and a GitHub Actions workflow that keeps the free-tier database from pausing.

## 08 · Evaluation & measurable results

| What was measured | Setup | Result |
|---|---|---|
| **Risk-check latency at scale** | 50,000 Drug nodes + 500,000 `INTERACTS_WITH` edges loaded into live Neo4j; a patient with 20 medications; 30 runs of `POST /risk-check` | **p50 120.9 ms · p95 259.9 ms** (target ≤ 2,000 ms). Min 94 ms. The first cold-cache run took 2,043.9 ms while Neo4j warmed its caches. |
| **Schema at scale** | Same 550k-element dataset | Constraints still rejected duplicate relationship ids at 500k+ edges. No redesign was needed. The synthetic data was tagged and fully deleted afterwards. |
| **Graph-view responsiveness** | Live app, from click to the graph appearing, network round trip included | **465–812 ms** (target ≤ 1 s) |
| **Rendering library benchmark** | 50 synthetic nodes, headless | Default physics layouts took ~1,200 ms. The tree-style layout took **~189 ms** and the grid layout **~93 ms**. |
| **Automated test suite** | Vitest: pure domain rules + use cases run against in-memory fakes | **374 tests** (314 API + 60 web) |
| **Grounding & safety scenarios** | Live end-to-end checks: real LLM, real Neo4j, real browser | Verified: severe-interaction detection (Warfarin + Aspirin), "did you mean" confirmation for typos, emergency escalation that survives a page reload, profile corrections ("I stopped taking X"), and correct "general" labelling of follow-up definition questions |

## 09 · What I would improve next

1. **A formal LLM evaluation set.** Build a labelled set of a few hundred chat messages and score extraction precision and recall, intake-gate accuracy, and grounding violations in CI, replacing scenario-based live checks.
2. **A real drug dataset.** Replace the curated demo catalog with a licensed or public source (e.g. RxNorm/DrugBank-style data) through the existing import pipeline, and measure recall against known dangerous pairs.
3. **Multi-step reasoning.** Add a "multi-hop explorer" for paths across several relationships (patient → drug → side effect → interacting drug), plus a side-by-side comparison with the equivalent SQL joins.
4. **HTTP integration and end-to-end tests in CI.** Route tests against a disposable Neo4j container, plus committed Playwright tests for each user journey.
5. **Dosage awareness and multiple patients.** Today, mentions of doses or of other people only trigger a disclosure. The next step is modelling dose-dependent severity and caregiver profiles.
6. **Cold-start mitigation.** Run a warm-up query on deploy to remove the ~2 s first-request penalty.

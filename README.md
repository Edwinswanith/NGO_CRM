# Connected Growth Lab CRM

Connected Growth Lab is a full-stack CRM and delivery-management prototype for a UK startup-support NGO. It brings startup relationships, membership, programmes, projects, events, campaigns, introductions, evidence and funder reporting into one connected workspace.

The product is designed for controlled client review. It includes realistic demonstration records in MongoDB, five role-based staff personas, complete workflow actions, responsive light-theme screens and a repeatable release test gate.

## Product scope

The application has 12 primary navigation modules plus secured contract-import, event-detail, project-workbook and report-review workspaces:

| Module             | What the client can review                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------- |
| Overview           | Role-specific workload, delivery signals, reporting blockers and upcoming events            |
| Organisations      | Startup profiles, ownership, membership state, connected delivery and relationship activity |
| Programmes         | Programme dates, targets, cases, sectors and reporting periods                              |
| Projects           | Portfolio health, milestones, workstreams, tasks, risks and named weekly updates            |
| My work            | Role-specific task board and calendar with completion actions                               |
| Outputs & evidence | Output achievements, evidence provenance, confidentiality and verification                  |
| Reports            | Readiness, source links, blockers, named approval and version history                       |
| Events             | Capacity, registrations, attendance, venues and campaign reach                              |
| Campaigns          | Audiences, consent rules, scheduling and approval                                           |
| Network            | Two-party-consent introductions and follow-up dates                                         |
| Membership         | Tiers, benefits, engagement, invoices, renewal decisions and retained periods               |
| Administration     | Data quality, taxonomies, automations, audit history and safe import preparation            |

Implemented capabilities include:

- connected project-delivery and membership workflows;
- normalized MongoDB persistence with dedicated contract, plan, event, asset, workbook, report, outbox and audit collections;
- create, update and soft-archive transactions with audit history;
- role-aware UI controls and server-side permission enforcement;
- task completion, evidence verification, membership renewal, report approval, campaign approval and automation recovery actions;
- global search, filters, responsive navigation, empty/loading/error states and accessible field validation;
- light visual language with white and cool-grey surfaces, navy content and pale-teal active navigation;
- Vite/React frontend, Express API and Vercel-ready routing.
- private contract-package ingestion with loss-accounted source units, six Gemini specialists, deterministic citation checks and owner-controlled approval;
- collection-based Gantt planning with immutable baselines, critical path and explicit downstream rescheduling;
- event commitments, aggregate attendance, restricted participant mode and evidence-gated completion;
- live CRM workbook projections plus validated dynamic and Medilink/UKSPF XLSX exports;
- immutable evidence-backed report snapshots, source-linked claims, fact verification and controlled PDF/DOCX exports;
- optional Microsoft Entra ID authentication and private Vercel Blob assets, both required before production enablement.

## Demonstration data

The client-test baseline is versioned in `server/seed-data.mjs` and written to the `connected_growth_lab` MongoDB database. It currently contains:

| Collection               |    Records | Demonstration coverage                                                               |
| ------------------------ | ---------: | ------------------------------------------------------------------------------------ |
| Users                    |          5 | One named staff persona for each role                                                |
| Organisations            |          7 | HealthTech, ClimateTech, LegalTech, AgriTech, BioTech, CleanTech and AI startups     |
| Programmes / cases       |      3 / 3 | Active, at-risk and blocked delivery paths                                           |
| Projects / tasks         |     5 / 10 | Workstreams, milestones, weekly update, priorities and completed work                |
| Memberships              |          6 | Three tiers, engagement, invoice states, a closed period and current renewal periods |
| Events / campaigns       |      4 / 3 | Planning through completed events, consent, reach and named campaign approval        |
| Introductions            |          3 | Proposed, consent-requested and meeting-scheduled networking journeys                |
| Outputs / evidence       |      4 / 4 | Draft through verified outputs, provenance, confidentiality and named verification   |
| Reports                  |          4 | Draft, preparing, in-review and approved reporting states                            |
| Taxonomies / automations |      5 / 4 | Controlled terms and active/paused operational rules                                 |
| Audit events             | 1 baseline | Seed provenance; all client transactions append named audit events                   |

Every client-facing form field has a representative populated value somewhere in the baseline. Zero, `false` and `null` are retained only where they communicate a meaningful workflow state—for example zero attendance before an event, missing evidence before verification or an open-ended current membership period.

Coverage is enforced by `server/demo-data-contract.mjs`. It checks all core and lifecycle fields, record counts, five distinct roles, at least six sectors, unique IDs and cross-collection references. `npm run test:demo-data` validates both the committed fixture and the records actually stored in MongoDB.

## Five client-test personas

Use the persona selector at the bottom of the navigation to change role context.

| Persona        | Role                              | Recommended review journey                                                                        |
| -------------- | --------------------------------- | ------------------------------------------------------------------------------------------------- |
| Maya Patel     | Programme & Project Manager       | Upload a contract package, resolve operational blockers, approve it and review the generated plan |
| Eleanor Clarke | Membership & Relationship Manager | Open a membership, inspect engagement and confirm a renewal without losing history                |
| Hannah Lewis   | Impact & Reporting Officer        | Review contract coverage, verify evidence and complete report fact review                         |
| Sam Reed       | Operations & Data Administrator   | Inspect agent runs, resolve a dead letter and confirm override audit provenance                   |
| Aisha Hussain  | Events & Communications Manager   | Schedule a committed event, record attendance, upload evidence and complete it                    |

The role switcher is a prototype review mechanism, not production authentication. See [Deployment and security](docs/deployment.md) before sharing a hosted URL.

## Technology

- React 19 and React Router
- Vite 6
- Express 5
- MongoDB Atlas
- Zod request validation
- Vitest, Testing Library, Node test runner and Supertest
- Vercel serverless function adapter

The browser and API use the same origin. In local development Express serves `/api/*` and delegates frontend assets to Vite. In Vercel, `api/index.mjs` exports the Express application while SPA routes rewrite to the built client.

## Local setup

Prerequisites:

- Node.js 20 or newer;
- npm;
- a MongoDB connection string with access to a review database.

Install and configure:

```bash
npm install
cp .env.example .env.local
```

Set `MONGODB_URI` in `.env.local`. Never commit that file.

Prepare the baseline and start the application:

```bash
npm run seed
npm run dev
```

The default local URL is `http://127.0.0.1:4173`. The API health endpoint is `http://127.0.0.1:4173/api/health`.

## Commands

| Command                     | Purpose                                                                     |
| --------------------------- | --------------------------------------------------------------------------- |
| `npm run dev`               | Start the Vite frontend and Express API locally                             |
| `npm run seed`              | Restore the versioned MongoDB client-test baseline                          |
| `npm run test:demo-data`    | Validate all demo fields and relationships in the fixture and live database |
| `npm run test`              | Run component, permission and formatting tests                              |
| `npm run test:integration`  | Run real MongoDB API and workflow tests                                     |
| `npm run build`             | Create the production client and Sites handoff package                      |
| `npm run build:workflows`   | Validate and build durable Workflow SDK handlers                            |
| `npm run migrate:gantt`     | Idempotently backfill embedded plan items and baselines into collections    |
| `npm run retention:dry-run` | Preview contract-source and generated-export retention candidates           |
| `npm run retention:apply`   | Apply the reviewed asset-retention candidates                               |
| `npm run test:sites`        | Verify the Sites worker/package contract                                    |
| `npm run test:vercel`       | Verify Vercel build and routing configuration                               |
| `npm run test:security`     | Audit production dependencies for published vulnerabilities                 |
| `npm run test:all`          | Run the complete release gate in sequence                                   |
| `npm run cleanup:qa`        | Remove named QA transactions and restore the baseline seed                  |

Run the full gate before a client handoff or deployment:

```bash
npm run test:all
npm run test:security
npm run cleanup:qa
```

## API summary

| Method and path                           | Purpose                         |
| ----------------------------------------- | ------------------------------- |
| `GET /api/health`                         | Database connectivity check     |
| `GET /api/session/personas`               | Available client-test personas  |
| `GET /api/dashboard`                      | Role-specific overview data     |
| `GET /api/search?q=`                      | Connected global search         |
| `GET /api/:resource`                      | Filtered list of active records |
| `POST /api/:resource`                     | Validated record creation       |
| `GET /api/:resource/:id`                  | One active record               |
| `PATCH /api/:resource/:id`                | Validated partial update        |
| `DELETE /api/:resource/:id`               | Soft archive                    |
| `POST /api/:resource/:id/actions/:action` | Controlled workflow transition  |

In non-production demo mode only, requests use `x-user-id` to exercise the five test personas. That header is rejected whenever Entra is enabled and cannot be enabled in Production. The API resolves the corresponding development user and enforces permissions independently of disabled UI controls.

When `ENABLE_ENTRA_AUTH=true`, every protected request instead requires an Entra access token. Production rejects development persona headers. Contract, asset, Gantt/event, workbook and evidence-backed report actions use dedicated strict endpoints; see [Contract intelligence](docs/contract-intelligence.md) for the full API and control model.

## Vercel deployment

The repository is deployable from its root with the included `vercel.json` and `api/index.mjs`.

1. Import this GitHub repository in Vercel.
2. Keep the framework preset as Vite.
3. Configure the variables in `.env.example` separately for Preview and Production. Entra is mandatory in Production; contract intelligence additionally requires private R2 or Blob storage, paid Gemini processing and malware scanning. For R2 direct uploads, merge the CORS rule documented in [Contract intelligence](docs/contract-intelligence.md) into the bucket.
4. Allow the Vercel runtime to reach MongoDB Atlas.
5. Enable Vercel Deployment Protection for client review.
6. Verify `/api/health`, direct route refreshes and one controlled persistence transaction.

Deploy and migrate with `ENABLE_CONTRACT_AGENT=false`. Publish and verify the Workflow SDK handlers, complete the labelled evaluation corpus, then enable the feature in Preview only. Production startup fails closed if Entra is not configured or if contract intelligence is enabled without private asset storage, paid Gemini, malware scanning and durable Workflow configuration.

For a temporary shared prototype while Entra registration is pending, set `ENABLE_PRODUCTION_DEMO=true`, `ENABLE_DEMO_PERSONAS=true`, `ENABLE_ENTRA_AUTH=false` and `CONTRACT_PROCESSOR=disabled`. This explicit exception exposes the seeded persona switch and must not be used with live contract processing or retained client data. Remove it as soon as Entra is provisioned.

For a short, sample-document-only contract test before Entra and a malware scanner are available, the narrower UAT exception can be enabled with `ENABLE_CONTRACT_UAT=true`, `ALLOW_UAT_SAMPLE_FILE_VALIDATION=true`, `CONTRACT_UAT_SYNC_PROCESSING=true` and `VITE_CONTRACT_UAT=true`, alongside demo personas, R2 and Gemini. This public mode accepts only non-sensitive files up to 4 MB, rate-limits uploads, performs file-signature validation rather than malware scanning, and records a seven-day retention expiry. Disable all five UAT/demo switches after testing.

## Repository and secret safety

This application directory is the repository root. Parent design/research folders, generated builds, local QA screenshots, dependencies, `.vercel` state and environment files are intentionally excluded.

Before any production launch:

- rotate credentials used during development;
- use separate least-privilege database users for preview and production;
- provision the Entra registration, enable token verification and confirm the development persona selector is unavailable;
- review retention, consent, data protection and audit requirements with the client;
- back up the database and define recovery ownership.

## Documentation

- [Contract Intelligence v2 target architecture](docs/ARCHITECTURE.md)
- [Current application architecture](docs/current-architecture.md)
- [Database and API](docs/database.md)
- [Testing and five-persona validation](docs/testing.md)
- [GitHub, Vercel and security](docs/deployment.md)
- [Visual and UX review](design-qa.md)
- [Contract intelligence, Gantt, events, workbook and report controls](docs/contract-intelligence.md)

Secrets are excluded from source files, fixtures, tests, screenshots and documentation.

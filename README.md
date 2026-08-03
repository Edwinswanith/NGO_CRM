# Connected Growth Lab CRM

Connected Growth Lab is a full-stack CRM and delivery-management prototype for a UK startup-support NGO. It brings startup relationships, membership, programmes, projects, events, campaigns, introductions, evidence and funder reporting into one connected workspace.

The product is designed for controlled client review. It includes realistic demonstration records in MongoDB, five role-based staff personas, complete workflow actions, responsive light-theme screens and a repeatable release test gate.

## Product scope

The application has 16 routed views across 12 navigation modules:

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
- MongoDB persistence across 16 collections;
- create, update and soft-archive transactions with audit history;
- role-aware UI controls and server-side permission enforcement;
- task completion, evidence verification, membership renewal, report approval, campaign approval and automation recovery actions;
- global search, filters, responsive navigation, empty/loading/error states and accessible field validation;
- light visual language with white and cool-grey surfaces, navy content and pale-teal active navigation;
- Vite/React frontend, Express API and Vercel-ready routing.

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

| Persona        | Role                              | Recommended review journey                                                         |
| -------------- | --------------------------------- | ---------------------------------------------------------------------------------- |
| Maya Patel     | Programme & Project Manager       | Open Diagnostic adoption plan, review connected work and save a weekly update      |
| Eleanor Clarke | Membership & Relationship Manager | Open a membership, inspect engagement and confirm a renewal without losing history |
| Hannah Lewis   | Impact & Reporting Officer        | Review evidence provenance, verify an eligible record and inspect report blockers  |
| Sam Reed       | Operations & Data Administrator   | Add a taxonomy term, recover an automation and confirm the audit entries           |
| Aisha Hussain  | Events & Communications Manager   | Create an event, review consent controls and approve a campaign                    |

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

| Command                    | Purpose                                                                     |
| -------------------------- | --------------------------------------------------------------------------- |
| `npm run dev`              | Start the Vite frontend and Express API locally                             |
| `npm run seed`             | Restore the versioned MongoDB client-test baseline                          |
| `npm run test:demo-data`   | Validate all demo fields and relationships in the fixture and live database |
| `npm run test`             | Run component, permission and formatting tests                              |
| `npm run test:integration` | Run real MongoDB API and workflow tests                                     |
| `npm run build`            | Create the production client and Sites handoff package                      |
| `npm run test:sites`       | Verify the Sites worker/package contract                                    |
| `npm run test:vercel`      | Verify Vercel build and routing configuration                               |
| `npm run test:all`         | Run the complete release gate in sequence                                   |
| `npm run cleanup:qa`       | Remove named QA transactions and restore the baseline seed                  |

Run the full gate before a client handoff or deployment:

```bash
npm run test:all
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

Requests use `x-user-id` during prototype review. The API resolves the corresponding persona and enforces its permissions independently of disabled UI controls.

## Vercel deployment

The repository is deployable from its root with the included `vercel.json` and `api/index.mjs`.

1. Import this GitHub repository in Vercel.
2. Keep the framework preset as Vite.
3. Add `MONGODB_URI` in Vercel Project Settings for Preview and Production.
4. Allow the Vercel runtime to reach MongoDB Atlas.
5. Enable Vercel Deployment Protection for client review.
6. Verify `/api/health`, direct route refreshes and one controlled persistence transaction.

Do not expose the writable prototype as an unrestricted public production service until real authentication, session handling and production security controls are added.

## Repository and secret safety

This application directory is the repository root. Parent design/research folders, generated builds, local QA screenshots, dependencies, `.vercel` state and environment files are intentionally excluded.

Before any production launch:

- rotate credentials used during development;
- use separate least-privilege database users for preview and production;
- replace the persona switcher with real authentication and server-issued sessions;
- review retention, consent, data protection and audit requirements with the client;
- back up the database and define recovery ownership.

## Documentation

- [Architecture](docs/architecture.md)
- [Database and API](docs/database.md)
- [Testing and five-persona validation](docs/testing.md)
- [GitHub, Vercel and security](docs/deployment.md)
- [Visual and UX review](design-qa.md)

Secrets are excluded from source files, fixtures, tests, screenshots and documentation.

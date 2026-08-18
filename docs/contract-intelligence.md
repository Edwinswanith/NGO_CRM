# Contract intelligence implementation

This document describes the implemented contract-to-delivery workflow. It is an implementation-control document, not a claim that the feature is safe to enable before the production gates are met.

For the future typed CIR, deterministic PlanGraph and numbered release programme, see [Contract Intelligence v2 target architecture](ARCHITECTURE.md). Target requirements in that document are not implemented merely because they are documented.

## System boundary

The CRM remains the source of truth. Contracts and supporting files are private assets; Gemini produces versioned proposals only. A proposal cannot create a project, Gantt item, event, workbook definition, output or report value until the accountable contract owner reviews and approves the current proposal version.

## Local development mode

Asset storage and intelligence processing are independent. For local UAT, set `CONTRACT_ASSET_STORE=local` and `VITE_CONTRACT_ASSET_STORE=local`; source files are stored under the ignored `.local-store/` directory. Production can use private Cloudflare R2 storage by setting both asset-store values to `r2` and configuring `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` on the server. R2 objects receive unique keys beneath the `connected-growth-platform/` prefix, so concurrent uploads and historic source citations cannot overwrite one another. Set `CONTRACT_PROCESSOR=fixture` for a transparent no-LLM run, or `CONTRACT_PROCESSOR=gemini` plus a server-only `GEMINI_API_KEY` to exercise the real specialist pipeline against local files. The legacy `CONTRACT_STORAGE=local` setting remains a fixture-compatible fallback. Local storage and the fixture processor are rejected during production startup.

```mermaid
flowchart LR
  A[Entra user] --> B[Local or private R2 or Blob upload]
  B --> C[Malware clearance]
  C --> D[Page paragraph table and range manifest]
  D --> E1[Project specialist]
  D --> E2[Delivery specialist]
  D --> E3[Schedule specialist]
  D --> E4[Finance specialist]
  D --> E5[Reporting specialist]
  D --> E6[Planning evidence specialist]
  E1 --> S[Canonical contract specification]
  E2 --> S
  E3 --> S
  E4 --> S
  E5 --> S
  E6 --> S
  S --> P[Plan architect synthesis]
  P --> R[Independent plan reviewer]
  E1 --> F[Deterministic reconciliation and citation checks]
  E2 --> F
  E3 --> F
  E4 --> F
  E5 --> F
  R --> F
  F --> G[Human questions and owner approval]
  G --> H[MongoDB transaction]
  H --> I[Project Gantt events workbook and reports]
```

## Implemented controls

- Entra bearer tokens are verified with the tenant JWKS, issuer and API audience. The immutable `oid` claim maps to `users.externalOid`; browser role values are ignored.
- Development persona headers are unavailable in production.
- Contract source files use short-lived direct-to-R2 or direct-to-Blob uploads and never pass through the JSON API body.
- File extension, declared MIME, magic bytes, size, package size, checksum and OpenXML decompression limits are checked. Image metadata is removed.
- Production contract processing requires a malware scanner result of `CLEAN`. Basic validation is limited to non-production UAT fixtures.
- PDF pages, DOCX paragraphs/tables and XLSX row ranges become stable hashed source units. DOCX paragraphs duplicated inside canonical table units are accounted for without being sent to Gemini twice. The manifest records expected, readable, analysis and duplicate counts; parser-limit truncation is a blocker rather than a silent omission.
- Project, delivery, explicit-schedule, planning-evidence, finance/workbook and reporting/compliance specialists receive only routed source-unit batches and run with bounded concurrency. A final plan architect reconciles planning candidates into a coherent project-specific delivery proposal. Deterministic project-date rules, reconciliation and citation verification run after the specialists. Conflicting facts become `CONFLICT`; absent facts remain `MISSING`.
- Specialist results are normalised into a versioned canonical contract-project specification before plan synthesis. It records the detected contract family, authority-ranked documents, project facts, obligations, outputs, schedule facts, plan candidates, finance, reporting, source accounting and exact source register. The contract family is inferred from evidence; there are no grant-only task templates applied to service, partnership or application documents.
- Gemini 3.6 Flash is the default extraction, planning and independent-review model. Calls use Gemini 3.6 thinking levels and structured JSON schemas rather than deprecated sampling or numeric thinking-budget parameters. `GEMINI_EXTRACT_MODEL`, `GEMINI_PLANNING_MODEL` and `GEMINI_REVIEW_MODEL` remain explicit deployment overrides.
- After reconciliation, an independent reviewer checks the canonical specification for unsupported claims, missing source-backed coverage, authority conflicts, scope mismatches and schedule risks. Its findings require exact citations and are advisory `REVIEW_REQUIRED` signals only; they never become automatic blockers or approvals. Deterministic validation and the contract owner remain authoritative.
- The contract ledger, quarterly targets, PM controls and Gantt are separate outputs. Legal, audit, publicity and record-retention clauses are not promoted to schedule rows. Planning activities require exact citations. Exact dates remain facts; a source-relative date is accepted only when it is deterministically calculated from a cited anchor. Otherwise the activity remains undated until a human enters dates.
- The operational plan preserves source-derived phases and delivery streams, including parallel contract lots. Activities, concrete deliverables, recurring processes, governance controls, milestones and conditional external dependencies remain distinct types instead of being flattened into deliverables.
- A source role is not a named CRM assignee. Extracted rows retain `ownerRole`, while `ownerId` defaults to the accountable contract owner who created the import. A reviewer can optionally reassign an individual activity to another CRM user without changing the source-derived role.
- Repeated commitments such as three accelerator cohorts or nine peer-network sessions retain their source-backed count and recurrence on the programme row. They do not become individually dated Gantt bars until a human schedules the instances. This prevents a numerical target from becoming fabricated calendar facts.
- Dependency relations record whether the source states the sequence. Document order and generic project-management practice never create dependencies. Human reviewers can add planning dependencies explicitly; parallel delivery streams remain parallel unless the source or reviewer says otherwise.
- A critical path is returned only after an immutable baseline exists and every row has valid dates and resolvable dependencies. Before that point the UI states that no critical path has been calculated; source certainty is not presented as CPM certainty.
- Every specialist call stores its model ID, prompt and pipeline versions, source-unit IDs and hashes, token metadata when supplied, latency and final status. This receipt is the evidence that an LLM call occurred; fixture runs state explicitly that no LLM was called.
- Source excerpts are capped, canonicalised to an exact contiguous quotation from the cited unit and hashed. Invalid or ambiguous citations remain review blockers. Workbook formulas are retained as formula notices and are never interpreted as actual expenditure.
- When a model returns a stale or nonexistent source-unit ID, reconciliation may repair it only when the same asset contains the exact cited excerpt. Unmatched evidence still blocks approval. An explicitly stated final impact review is restored as an undated human-review item if synthesis omits it, and project completion depends on that review.
- `GET /api/contract-imports/:id/progress` exposes server-authored stages, source-unit coverage and human questions. The review screen polls this endpoint while processing instead of presenting an indefinite generic loader.
- Human corrections can link an exact source excerpt to an obligation, output, finance field or coverage item, and reviewers must resolve every review-required clause as extracted or deliberately excluded.
- Contract owners can review source-backed plan activities individually or use `Accept all plans`. The bulk action assigns the contract owner only to unassigned included rows, preserves intentional reassignments, confirms eligible dated assumptions and records one versioned audit event. It never fabricates dates, confirms undated rows or suppresses invalid/out-of-period date blockers. Only confirmed and non-excluded items can materialise, and excluded dependencies are removed during stable-ID materialisation.
- Corrections increment `version` and clear the current owner approval. Stale approval and edit attempts return `409`.
- The uploader is recorded as the accountable contract owner. That owner can correct the proposal, review operational and evidence scopes, and use one `approve-and-create` action to create the project. The decision records both review scopes, the actor, proposal version and timestamp in the audit trail. Other users cannot use the owner action; Programme Managers, Impact Officers and Platform Admins retain read-only oversight of the import. The legacy two-stage approval endpoints remain available for existing in-flight records.
- Materialisation uses stable IDs and one MongoDB transaction. General targets such as “deliver 10 events” create one commitment, not ten invented event dates.
- Collection-based Gantt writes validate dependency cycles and versions. Date moves require a server-generated impact preview; dependent tasks move only after explicit selection.
- Event completion validates owner, date, venue, attendance and specified evidence, then reconciles the linked commitment and Gantt projection.
- The live workbook edits owning domain records. It is not a generic spreadsheet database. Both dynamic and Medilink/UKSPF XLSX exports are checked for formula errors and external links.
- Evidence-backed reports freeze an immutable fact pack. Claims retain source IDs and source versions. Generator, Impact fact verifier and final approver are distinct for funder-facing reports.

## Data collections

The implementation adds `contractImports`, `contractProcessingRuns`, `contractSourceManifests`, `contractSourceUnits`, `contractProjectSpecs`, `extractionProposals`, `contracts`, `contractObligations`, `projectPlanItems`, `projectPlanBaselines`, `eventCommitments`, `eventAttendanceSummaries`, `eventParticipants`, `assets`, `workbookDefinitions`, `financialSummaries`, `reportSnapshots`, `reportClaims`, `agentRuns`, `outboxEvents`, `deadLetterJobs` and `exportJobs`.

Strict action routers own sensitive writes. The generic resource patch endpoint remains only for unaffected legacy modules.

## Rollout order

1. Rotate every credential previously shared in chat or screenshots.
2. Provision separate Preview and Production MongoDB users, Entra registrations, private Blob stores, paid Gemini processing and the malware scanner.
3. Deploy with `ENABLE_CONTRACT_AGENT=false`.
4. Run `npm run migrate:gantt` and verify counts and representative projects. New writes use the collections; reads retain one-release embedded fallback.
5. Build and deploy the Workflow SDK handlers with the application deployment. Keep `ENABLE_CONTRACT_AGENT=false` until handler health is verified; Production refuses to enable contract intelligence unless `ENABLE_DURABLE_WORKFLOW=true`.
6. Enable the feature only in Preview. Evaluate 30–50 labelled representative agreements and the scenarios listed below.
7. Enable Production only after every quality gate passes and the client approves retention and data-processing terms.

## Required environment

Production startup fails closed unless MongoDB and Entra are configured. An R2 deployment requires all four `R2_` server variables. Enabling contract intelligence additionally requires private asset storage, Gemini and malware scanning. See `.env.example` for exact variable names. Gemini and R2 credentials are server-only and must never use a `VITE_` prefix.

The contract pipeline defaults to `gemini-3.6-flash`. For an explicit deployment configuration, set `GEMINI_EXTRACT_MODEL=gemini-3.6-flash`, `GEMINI_PLANNING_MODEL=gemini-3.6-flash`, `GEMINI_REVIEW_MODEL=gemini-3.6-flash` and `GEMINI_THINKING_LEVEL=medium`. Model upgrades must still pass the labelled UAT corpus below; changing the model name alone is not a quality gate.

### Temporary sample-contract UAT without Entra

The production demo can expose a deliberately narrower contract test while Entra registration and malware scanning are pending. Set `ENABLE_PRODUCTION_DEMO=true`, `ENABLE_DEMO_PERSONAS=true`, `ENABLE_ENTRA_AUTH=false`, `ENABLE_CONTRACT_UAT=true`, `ALLOW_UAT_SAMPLE_FILE_VALIDATION=true`, `CONTRACT_UAT_SYNC_PROCESSING=true`, `VITE_CONTRACT_UAT=true`, `CONTRACT_PROCESSOR=gemini` and both asset-store values to `r2`. The server proxies each upload to avoid browser bucket-CORS dependencies, limits each file to 4 MB, checks its file signature and checksum, rate-limits the public UAT endpoint, and records a seven-day retention expiry.

This is not a malware scan and is not suitable for personal data, confidential agreements or unrestricted production use. The UI labels the mode accordingly. Normal production remains fail-closed and still requires Entra, malware scanning and durable processing.

R2 browser uploads use presigned `PUT` URLs and therefore require a bucket CORS policy. Add or merge this rule in Cloudflare R2 > `mediscript` > Settings > CORS Policy; do not replace unrelated rules in a shared bucket:

```json
[
  {
    "AllowedOrigins": [
      "https://ngo-crm-blue.vercel.app",
      "http://127.0.0.1:4173",
      "http://localhost:4173"
    ],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

The S3 object credential can upload and read files but may not be authorised to edit bucket CORS. Use the Cloudflare dashboard or a Cloudflare API token with bucket configuration permission for this one-time setting.

The Workflow SDK sources are validated and built with:

```bash
npm run build:workflows
```

The feature flag must remain off in any deployment that has not published the generated workflow handlers. The ordinary application build deliberately remains independently verifiable with `npm run build`.

## UAT and quality gates

The acceptance corpus must include executed contracts, undated event targets, contracts with no events, signed variations, scanned PDFs, DOCX tables, XLSX schedules, conflicts, missing owners, prompt-injection text, duplicate uploads, aggregate attendance, consented participant details and reports before/after evidence verification.

Production thresholds remain:

- at least 95% exact match for explicit core fields;
- at least 92% obligation recall;
- at least 98% correct source mapping;
- zero unsupported values materialised without approval;
- at least 90% recall for human-labelled operational activities, at least 95% precision for Gantt inclusion, at least 98% citation precision, and zero inferred dates presented as contractual facts;
- zero duplicate records after retries;
- 100% CRM/workbook/report reconciliation;
- zero cross-role sensitive-data access failures;
- 100% approved report facts linked to a source and version.

These are release gates, not values hard-coded into UI copy. Evaluation results must be retained as a separate UAT artifact.

## Owner-led and oversight journeys

| Persona            | Required journey                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract owner     | Upload a clean package, correct all extracted fields, review obligations/Gantt/events/reporting evidence, approve the current version and create the project. |
| Programme Manager  | Monitor contract imports and live delivery work across the portfolio; provide management oversight without blocking owner setup.                       |
| Impact Officer     | Review reporting fields and evidence rules for oversight, then verify event evidence and report claims after project creation.                        |
| Events Manager     | Schedule explicit events, record aggregate attendance, upload evidence and complete an evidence-ready event.                                  |
| Platform Admin     | Resolve a dead letter with a reason, inspect audit provenance and test that overrides create a distinct audit action.                         |
| Membership Manager | Read permitted portfolio summaries and receive `403` for contract approvals, restricted assets, participant details and report approval.      |

## Exclusions

No donor portal, external share link, Excel re-import, accounting ledger, SharePoint mirror, offline editing, e-signature or automatic use of photographs is included in v1. Actual expenditure is limited to approved imported/manual summaries; Gemini is explicitly prohibited from inventing it.

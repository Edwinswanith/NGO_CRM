# Contract Intelligence v2 target architecture

> Status: north-star specification. This document describes the target architecture, not the current implementation. See [Current architecture](current-architecture.md) and [Contract intelligence implementation](contract-intelligence.md) for behaviour that exists today.

This document specifies the target architecture. Implementation happens through numbered release prompts. No agent implements more than one release per branch. The north-star document is never pasted into a coding agent; each agent receives one release prompt, limited to that release's interfaces, gates and human-verification checklist.

Each release has its own branch and pull request. It merges only after its automated exit gates pass and a human verifies the delivery-report checklist on screen. A later release does not start before that sign-off.

## 1. Purpose and target outcome

Connected Growth Lab must turn varied contract packages into trustworthy operational plans without presenting model guesses as contract facts. The target system must:

- preserve every source document and source-unit hash;
- distinguish contractual facts, human decisions and delivery actuals;
- compile repeatable plans from approved information rather than free-form model output;
- make every date, person assignment, dependency, claim and artifact explainable;
- isolate every contract from all other contracts from the first stored record;
- support small organisations without creating approval theatre;
- evaluate extraction approaches on labelled client packages before selecting a winner;
- retain human authority over ambiguous or absent information.

The target is not a single model prompt or a monolithic rebuild. It is a sequence of independently testable releases that progressively replaces the current proposal pipeline.

## 2. The three truth planes

```mermaid
flowchart LR
  S["Source truth\nDocuments, units, hashes, citations"] --> C["Approved planning truth\nCIR versions, role mappings, PlanGraph"]
  C --> D["Delivery truth\nStatus, actuals, evidence, reports"]
  C --> A["Artifacts\nGantt, XLSX, PNG, chat grounding"]
  D --> A
```

### 2.1 Source truth

Source truth consists of immutable uploaded documents, parsed source units, exact excerpts, locators and content hashes. Extraction may propose an interpretation, but it cannot change source truth.

### 2.2 Approved planning truth

Approved planning truth consists of immutable Canonical Information Record (CIR) versions, approved role-to-person mappings and an approved PlanGraph. Every approval binds to the content hash it reviewed. Editing creates a new revision and invalidates approvals for the previous content.

### 2.3 Delivery truth

Delivery truth consists of live CRM state: assignments, progress, actual expenditure, evidence, attendance, report submissions and other operational actuals. Delivery records may refer back to approved planning truth but never rewrite it.

Generated artifacts are projections of approved planning and delivery truth. They are not a fourth source of truth.

## 3. Engineering laws

These laws apply from the first release that creates the relevant record or behaviour.

1. **Scope every record and query.** Every new collection stores `tenantId`, `workspaceId` and `contractId`, has compound indexes beginning with those fields, and is accessed through scoped queries. Until a second client onboards, `tenantId` is stamped with one configured constant; the isolation discipline is still real.
2. **Cite contractual values.** A contractual value has at least one valid source reference and matching source/excerpt hashes.
3. **Audit human values.** A human-provided value records actor, timestamp and reason.
4. **Keep roles separate from people.** A source role becomes a named assignee only through an approved role mapping or explicit human assignment.
5. **Classify every date.** A date is `CONTRACTUAL`, `DERIVED` or `HUMAN_CONFIRMED`; otherwise the item is `UNSCHEDULED`.
6. **Make compilation deterministic.** Identical CIR content, role mappings, compiler version and runtime context produce the same PlanGraph hash.
7. **Prevent cross-contract retrieval.** No scoped read, model context, cache key, projection or chat tool may retrieve another contract's data.
8. **Bind decisions to content.** CIR, plan and artifact approvals include the exact content hash and version.
9. **Treat actuals as operational data.** Models cannot invent expenditure, attendance, completion or evidence.
10. **Expose non-production time.** A demonstration or injected clock is acceptable only when a visible banner appears on every screen that renders time.

### 3.1 Do not

- Do not invent dates, dependencies, critical paths, people, events or deliverable instances.
- Do not turn numeric targets into scheduled rows without a supported or human-confirmed schedule.
- Do not allow direct writes to derived claim or artifact projections.
- Do not accept a source excerpt merely because it shares keywords with a claim.
- Do not let a model result approve itself or silently resolve a conflict.
- Do not expose portfolio or external-research context to contract-scoped processing.
- Do not migrate legacy projects without a dry run and explicit preservation of actuals.
- Do not tune against a holdout package.
- Do not implement more than one numbered release in one branch.

## 4. High-level target design

```mermaid
flowchart TD
  U["Private contract package"] --> M["Scoped source manifest"]
  M --> E["Extraction benchmark mode"]
  E --> V["Deterministic semantic and hash verifier"]
  V --> C["Versioned CIR draft"]
  C --> H["Human CIR review"]
  H --> CA["Approved CIR hash"]
  CA --> CL["Derived claim projection"]
  CA --> PC["Pure plan compiler"]
  RM["Approved role mappings"] --> PC
  RC["Contract runtime context and calendar"] --> PC
  PC --> PG["Versioned PlanGraph"]
  PG --> PA["Plan approval"]
  PA --> SE["Status engines"]
  PA --> AS["PlanArtifactSpec"]
  AS --> GX["Gantt projection"]
  AS --> XL["XLSX artifact"]
  AS --> PN["PNG artifact"]
  CL --> CH["Contract-scoped chat"]
  PA --> CH
  SE --> CH
```

The language model proposes structured values. Deterministic code verifies provenance, builds projections and compiles plans. Humans resolve ambiguity, map roles, approve content and provide information absent from the package.

## 5. Canonical Information Record

The CIR is the immutable, versioned contract interpretation that sits between extraction and operational planning. It is the only approval surface for contract facts and the only input to contractual claim projection.

### 5.1 Provenance primitives

The target schemas use concrete Zod types. CIR schema files must fail lint or tests if they contain `z.unknown()` or `z.any()`. A section that cannot yet be typed does not exist in that release.

```ts
import { z } from "zod";

const SourceReference = z.object({
  tenantId: z.string().min(1),
  workspaceId: z.string().min(1),
  contractId: z.string().min(1),
  assetId: z.string().min(1),
  sourceUnitId: z.string().min(1),
  sourceUnitHash: z.string().min(1),
  locator: z.object({
    kind: z.enum(["PDF_PAGE", "DOCX_PARAGRAPH", "DOCX_TABLE", "XLSX_RANGE"]),
    label: z.string().min(1),
  }),
  excerpt: z.string().min(1),
  excerptHash: z.string().min(1),
});

const SemanticSupport = z.enum(["SUPPORTED", "PARTIAL", "UNSUPPORTED"]);
const SourceStatus = z.enum(["ACTIVE", "SUPERSEDED", "RETRACTED"]);
const ReviewStatus = z.enum(["PROPOSED", "REVIEW_REQUIRED", "CONFIRMED", "REJECTED"]);

const contractualValue = <T extends z.ZodType>(valueSchema: T) =>
  z.object({
    value: valueSchema,
    basis: z.literal("CONTRACTUAL"),
    sourceRefs: z.array(SourceReference).min(1),
    extractionRunId: z.string().min(1),
    modelConfidence: z.number().min(0).max(1),
    semanticSupport: SemanticSupport,
    sourceStatus: SourceStatus,
    reviewStatus: ReviewStatus,
  });

const humanValue = <T extends z.ZodType>(valueSchema: T) =>
  z.object({
    value: valueSchema,
    basis: z.literal("HUMAN_PROVIDED"),
    humanConfirmedBy: z.string().min(1),
    humanConfirmedAt: z.string().datetime(),
    humanReason: z.string().min(1),
    reviewStatus: z.literal("CONFIRMED"),
  });
```

`PARTIAL` means the cited text supports only part of the proposed meaning. For example, a source may state a £26,087 payment and separately mention July 2025, while not supporting the proposed dependency between that payment and a specific activity. The amount and period can be supported values; the dependency remains `PARTIAL` or `UNSUPPORTED` until confirmed by source or human action.

### 5.2 Date classification

```ts
const ContractualDate = contractualValue(z.string().date()).extend({
  dateClass: z.literal("CONTRACTUAL"),
});

const DerivedDate = z.object({
  value: z.string().date(),
  dateClass: z.literal("DERIVED"),
  ruleId: z.string().min(1),
  ruleVersion: z.string().min(1),
  inputs: z.array(z.object({ key: z.string().min(1), value: z.string().min(1) })).min(1),
  derivedAt: z.string().datetime(),
});

const HumanConfirmedDate = humanValue(z.string().date()).extend({
  dateClass: z.literal("HUMAN_CONFIRMED"),
});

const Unscheduled = z.object({
  dateClass: z.literal("UNSCHEDULED"),
  reason: z.string().min(1),
});

const ClassifiedDate = z.discriminatedUnion("dateClass", [
  ContractualDate,
  DerivedDate,
  HumanConfirmedDate,
  Unscheduled,
]);
```

Derived dates record the rule and all inputs. Runtime-dependent calculations use an injected business calendar selected by the CIR runtime context; they never read the process clock directly.

### 5.3 CIR identity and immutability

Every CIR stores:

- `logicalId`: stable identity across revisions of the same contract interpretation;
- `revisionId`: immutable identity for one revision;
- `version`: monotonic integer within the logical record;
- `contentHash`: canonical hash excluding storage metadata;
- `previousRevisionId`: direct predecessor, when present;
- `schemaVersion`, `extractorVersion` and `verifierVersion`;
- scoped identifiers and timestamps;
- typed sections introduced by the current release;
- review findings and approval state.

Corrections create a revision. Existing revisions are never overwritten. Approval records include `revisionId`, `contentHash`, actor, role, scope, timestamp and override metadata where applicable.

### 5.4 Typed CIR sections

Sections are introduced release by release but are fully typed whenever present:

- package identity and document authority;
- parties and source-declared roles;
- contractual period and supported project period;
- financial terms, payment conditions and claim requirements;
- obligations, deliverables, outputs and outcomes;
- reporting, evidence, audit, publicity and retention requirements;
- explicit schedule facts and recurring commitments;
- variations, supersession and affected claims;
- contract runtime context.

The CIR does not store named CRM assignees as extracted facts. It stores source roles. Named assignees live in approved role mappings or explicit operational assignments.

### 5.5 Contract runtime context

`ContractRuntimeContext` contains:

- `tenantId`, `workspaceId` and `contractId`;
- IANA timezone;
- selected business-calendar ID and version;
- applicable weekend and holiday rules;
- injected `asOf` instant;
- currency and locale;
- whether the clock is real or demonstrative.

Changing runtime context creates a new plan compilation. It cannot rewrite an approved CIR.

### 5.6 Variations and supersession

A variation creates new CIR claims that reference the superseded claim's `logicalId`. Supersession is claim-level rather than document-level so unaffected obligations remain stable. The system preserves the old revision, effective period and approvals. Recompilation produces a PlanGraph diff before a human chooses whether to rebase operational state.

## 6. Derived claim projection

`contractClaims` is a deterministic read projection built from one approved CIR revision. It supports retrieval, diffing, contract chat and UI display.

Only `buildContractClaimProjection(approvedCir)` may write the collection. Extractors, manual forms and HTTP endpoints cannot create or update claim rows independently.

Projection requirements:

- include CIR revision and content hash on every row;
- retain source references and semantic-support classification;
- use deterministic row IDs derived from scope, CIR revision and claim logical ID;
- delete and rebuild atomically for the same approved revision;
- produce byte-equivalent canonical output for identical input;
- pass a rebuild-equality test against the stored ledger.

Conflict resolution and review occur on the CIR draft. The projection changes only after approval of a new CIR revision.

## 7. Isolation and storage discipline

Every target collection uses the scope prefix:

```text
tenantId + workspaceId + contractId
```

Compound indexes begin with the same prefix and then add the collection-specific key. Repository functions require a scope object and never accept an unscoped contract ID. Cache keys, idempotency keys, model inputs, artifact paths and audit lookups use the same scope.

Contract-isolation tests begin in R2. Tests create at least two contracts in the same workspace and prove that reads, writes, projections, model context, chat tools and artifacts cannot cross the boundary. Multi-tenant portfolio features and cross-tenant permissions are deferred; scope fields are not deferred.

## 8. Extraction benchmark and deterministic verification

No extraction topology or model is declared the winner before benchmark evidence exists.

### 8.1 Runnable modes

- `full_package`: one structured extraction over the complete supported package context.
- `specialists`: routed source units processed by domain specialists and reconciled.
- `hybrid`: profiler, then extractors, then cross-document reconciler, then independent verifier. Models and thinking budgets are configurable per stage.

All modes emit the same CIR draft contract and processing receipt. Stage configuration is recorded in the receipt rather than embedded as architectural policy.

### 8.2 Evaluation budget

- Monthly Gemini limit: **£100 per calendar month**.
- Maximum estimated cost per evaluation run: **£10**.
- A run does not start if its estimate would exceed either remaining limit.
- Every mode reports input tokens, output tokens, estimated stage cost, mode total and cumulative monthly spend.
- Aborted and failed calls still count toward cumulative spend when billed.

### 8.3 Golden package layout

```text
tests/fixtures/packages/<package-id>/
├── manifest.json
├── groundtruth.json
└── documents/
```

The manifest identifies all documents, authority order, source-declared roles, package completeness and labelling status. `groundtruth.json` contains field assertions, supported excerpts, semantic classifications, operational activities and expected schedule relationships.

The Medilink agreement and its Schedule 1 application are one package. Golden fixture 2 is supplied only when the client's next complete package is collected and labelled. Package 5 is the first untouched holdout; no holdout-performance claim is made before it exists.

### 8.4 Structural gates

Structural gates block from the release that introduces the invariant and are measurable on a single package:

1. One hundred percent citation existence and hash validity for contractual claims.
2. Zero person assignments without approved role mapping or explicit human action.
3. Zero unclassified dates.
4. Identical CIR revision, role mappings, compiler version and runtime context produce an identical PlanGraph hash.
5. Zero cross-contract retrieval in scoped contexts.
6. Every exact assertion in the Medilink golden test passes.

### 8.5 Statistical gates

Statistical metrics are reported from fixture 2 onward and become release-blocking only when the corpus reaches ten labelled packages:

- field precision and recall;
- semantic citation-support rate;
- repeated-run stability;
- Gantt inclusion precision;
- operational-activity recall.

Reports include corpus composition, mode configuration, prompt/compiler versions, per-package results, aggregate results and cost. Corpus categories come from collected client packages rather than a predetermined contract taxonomy.

## 9. Pure plan compiler

The compiler consumes only:

- one approved CIR revision and content hash;
- approved role mappings;
- a versioned compiler rule set;
- injected contract runtime context and business calendar.

It does not call a language model, query live CRM state or read another contract.

### 9.1 PlanGraph

Each PlanGraph contains:

- scope, CIR revision/hash and compiler version;
- runtime-context and role-mapping hashes;
- plan `logicalId`, immutable `revisionId` and graph hash;
- typed phases, activities, milestones, recurring placeholders and external dependencies;
- source role and optional mapped person as distinct fields;
- classified start/end dates or `UNSCHEDULED` state;
- typed dependencies with provenance;
- claim/payment relationships;
- compile warnings and unresolved decisions.

Dependencies are included only when sourced, deterministically implied by a named rule, or explicitly confirmed by a human. Document order and generic project-management convention are not dependencies.

Recurring commitments retain count, cadence and source support. Individual occurrences remain placeholders until scheduled. Critical path is calculated only when all relevant rows have valid dates and resolvable dependencies; otherwise the graph explicitly reports that no critical path exists.

### 9.2 Diff and rebase

Compiling a new CIR revision produces a graph diff keyed by `logicalId`: added, changed, superseded and removed items. Rebase previews show the effect on live assignments, statuses, actuals and evidence. Actuals are never discarded or overwritten automatically.

### 9.3 Medilink outcome test

From generated PlanGraph data alone, an API consumer must be able to answer:

> What must be done in July 2025, which role owes it, and which payment of £26,087 depends on it?

This assertion is a compiler release gate and part of the overall definition of done. It validates the purpose of the system, not only its mechanisms.

## 10. Review and approval

### 10.1 CIR review

The review UI presents source and CIR draft side by side. Reviewers can accept supported values, correct interpretations, provide missing information, reject unsupported claims and record reasons. Human-provided values do not require fabricated source citations.

### 10.2 Role mapping

The source role remains visible. A separate mapping step connects that role to a CRM user for the contract/workspace. Mapping changes are versioned and auditable. An activity can also receive an explicit human assignment without changing the source role.

### 10.3 Separate plan approval

CIR approval confirms the interpreted contract. Plan approval confirms the compiled operational plan. Materialisation requires both approved hashes and refuses stale versions.

Default policy:

- one operational approver;
- one distinct finance approver whenever financial terms or claims exist;
- no finance approver when the CIR contains no financial terms or claims;
- optional strict configuration requiring three distinct approval scopes;
- every administrator override records actor, timestamp, affected scopes and reason.

## 11. Status engines and Gantt

Status is not inferred from labels or the wall clock. Type-specific state machines consume explicit commands and an injected clock.

Initial state machines include:

- plan item: `UNSCHEDULED`, `PLANNED`, `IN_PROGRESS`, `BLOCKED`, `COMPLETED`, `CANCELLED`;
- event: `DRAFT`, `SCHEDULED`, `DELIVERED`, `EVIDENCE_COMPLETE`, `CLOSED`, `CANCELLED`;
- payment claim: `NOT_DUE`, `ELIGIBLE`, `PREPARED`, `SUBMITTED`, `PAID`, `REJECTED`;
- reporting item: `NOT_STARTED`, `DRAFT`, `READY_FOR_REVIEW`, `APPROVED`, `SUBMITTED`.

Each transition defines actor permission, guard conditions, required evidence, emitted audit event and idempotency behaviour. Gantt reads the approved PlanGraph and live status projection; it does not create its own dates or dependencies.

## 12. Artifact system

`PlanArtifactSpec` is generated from one approved PlanGraph hash. It defines the rows, hierarchy, labels, classified dates, role/person display, dependencies, warnings, timeline and metadata required by all renderers.

The XLSX workbook and PNG image are rendered from the same specification. Each artifact records:

- CIR revision/hash;
- PlanGraph revision/hash;
- PlanArtifactSpec hash;
- renderer name and version;
- generation timestamp;
- validation result.

Artifact validation proves that JSON, XLSX and PNG refer to the same specification. Renderers may change presentation but cannot change plan meaning.

## 13. Contract-scoped chat

Chat is delivered in capability order:

1. scoped reads over source truth, approved CIR, derived claims, approved PlanGraph and delivery actuals;
2. deterministic calculation tools for dates, totals and status summaries;
3. write previews showing exact proposed commands and affected records;
4. explicit confirmation before any write;
5. portfolio and external research only in later, separately authorised releases.

Every answer identifies its truth plane and supporting source IDs. Chat cannot silently convert a conversational statement into contractual or operational truth.

## 14. Workflow, caching and run metadata

Before R6, workflow scope is limited to:

- persisted stage state;
- idempotency keys;
- content-hash caching of model calls, so downstream failure never reruns unchanged extraction;
- basic run metadata: model, prompt version, tokens, estimated cost, latency and validation failures.

Dead-letter infrastructure and the full observability suite are introduced after R6 as part of production hardening. Caches are scoped and include source, prompt, schema and model-configuration hashes.

## 15. Target API and service boundaries

Target commands are strict, scope-aware and version/hash checked:

- create and revise a CIR draft;
- review and approve a CIR revision;
- create and approve role mappings;
- compile and diff a PlanGraph;
- approve a PlanGraph hash;
- rebuild the claim projection;
- materialise approved hashes;
- transition a typed delivery state;
- generate and validate artifacts;
- run an evaluation mode within budget.

Target reads expose approved CIR revisions, source-backed claims, PlanGraph revisions/diffs, approval history, artifact metadata, evaluation reports and scoped chat tools. There is no generic CIR, claim, plan or artifact patch endpoint.

Commands reject:

- absent or mismatched scope;
- stale version or content hash;
- invalid approval policy;
- unsupported source references;
- unclassified dates;
- unmapped person assignments;
- writes to derived projections.

## 16. Legacy migration

Migration runs only after the target model and status engine exist.

1. Produce a read-only inventory and dry-run report.
2. Map legacy records to scoped logical identities without altering originals.
3. Preserve assignments, actual dates, status history, expenditure, attendance and evidence as delivery truth.
4. Identify values with no contractual provenance as human/legacy-provided rather than contractual.
5. Produce per-project diffs and unresolved decisions.
6. Require human approval before applying.
7. Keep rollback references and reconciliation totals.

Migration never manufactures CIR approval or PlanGraph provenance for legacy data.

## 17. Release programme

### R1 — Truthfulness hotfix

- Branch: `feat/r1-truthfulness-hotfix`
- Status: separate prompt already issued; do not reimplement as part of v2.
- Purpose: stop unsupported dates, people, dependencies and critical-path claims from being presented as facts.

### R2 — CIR foundation

- Branch: `feat/r2-cir`
- Deliver: typed CIR schemas, versioning, immutability, approval binding to content hash, deterministic claim projection, golden fixture 1 loader, scope fields and compound indexes.
- Gates: CIR schema contains no untyped escape hatches; contractual citations and hashes validate; projection rebuild equals storage; two-contract isolation passes; Medilink R2 assertions pass.
- Human check: review one Medilink CIR revision and confirm source facts, human values and roles remain visibly distinct.

### R3 — Verifier and evaluation harness

- Branch: `feat/r3-verifier-eval`
- Deliver: deterministic verifier, package-based evaluation harness, three runnable extraction modes, token/cost accounting and baseline report on available fixtures.
- Gates: structural metrics are live; statistical metrics are reported without premature pass claims; per-run and monthly budget limits fail closed.
- Human check: compare mode outputs and costs without selecting a winner unsupported by the available corpus.

### R4 — Pure plan compiler

- Branch: `feat/r4-plan-compiler`
- Deliver: versioned rules, injectable business calendar, classified dates, recurring placeholders, logical/revision IDs, graph hash, diff/rebase and perturbation tests.
- Gates: deterministic graph hash; zero unclassified dates; zero unsupported person assignments or dependencies; all Medilink exact-date assertions and the £26,087 outcome test pass.
- Human check: inspect the Medilink July 2025 answer and one variation diff.

### R5 — Review and approval

- Branch: `feat/r5-review-approval`
- Deliver: split-screen CIR review, missing-information workflow, role-to-person mapping, separate CIR/plan approvals and materialisation from approved hashes only.
- Gates: stale hashes fail; default and strict policies pass; finance separation is enforced when applicable; overrides are audited.
- Human check: complete one owner-led review, one finance approval and one optional reassignment.

### R6 — Status engine and Gantt

- Branch: `feat/r6-status-gantt`
- Deliver: type-specific state machines, injected clock and Gantt consuming the approved PlanGraph.
- Gates: transition guards, idempotency and audit tests pass; demo-clock banner appears on every time-rendering route; Gantt hash matches its source PlanGraph.
- Human check: move one item through its valid lifecycle and confirm an invalid transition is explained.

### R7 — Artifact system

- Branch: `feat/r7-artifacts`
- Deliver: PlanArtifactSpec, XLSX and PNG renderers, validation and hash matching.
- Gates: JSON/XLSX/PNG derive from the same spec hash; artifact validation detects altered or stale output.
- Human check: compare the same plan in Gantt, workbook and PNG form.

### R8 — Contract chat

- Branch: `feat/r8-contract-chat`
- Deliver: scoped read and calculation tools first, then write previews and confirmation flow.
- Gates: citations and truth-plane labels are present; cross-contract prompts retrieve nothing; no write occurs without exact preview confirmation.
- Human check: ask the Medilink July/payment question and preview, then cancel, a write.

### R9 — Production hardening

- Branch: `feat/r9-production-hardening`
- Deliver: legacy migration, deferred dead-letter handling, observability, caching, CI and production gates.
- Gates: migration dry run reconciles totals and preserves actuals; retry/cache behaviour is idempotent; security, recovery and production configuration gates pass.
- Human check: review migration diffs, operational dashboards and rollback instructions before production enablement.

## 18. Parallel human workstream

This work is not delegated to a coding agent:

1. Collect the client's next complete package: agreement, application, award letter and variations.
2. Draft its ground truth and complete a 30-minute verification with the client's programme manager before committing it as fixture 2.
3. Repeat toward ten labelled packages.
4. Keep package 5 untouched during prompt and mode tuning.
5. Record the actual portfolio's funders, contract families and reporting cadences so evaluation categories reflect the filing cabinet.

## 19. Per-release delivery report

Every release report starts with its human-verification checklist and contains:

- starting and final commit SHAs;
- branch name;
- files changed;
- tests added;
- before and after results;
- structural and applicable statistical gate outputs;
- tests modified and the reason for each modification;
- incomplete or deferred items;
- sample JSON and, where applicable, XLSX and PNG artifacts.

The implementing agent does not claim more than the gates prove. The human performs the on-screen checklist and captures any screenshots required for project records.

## 20. Definition of done

The v2 programme is complete only when:

- all structural invariants pass on every labelled package;
- statistical gates pass after the corpus reaches ten packages;
- package 5 remains a valid holdout and its results are reported honestly;
- the Medilink July 2025 role/payment question is answerable from PlanGraph data alone;
- CIR, claims, plans, Gantt and artifacts share verifiable hashes and revision lineage;
- every contractual claim has valid provenance;
- every person assignment and date has an allowed basis;
- scoped isolation tests show zero cross-contract retrieval;
- approval, migration and override histories are auditable;
- migration preserves actuals and passes a human-reviewed dry run;
- the client signs each release checklist.

## 21. Amendment traceability

| Amendment | Where represented |
|---|---|
| A1 | Opening governance statement and release programme |
| A2 | Per-release delivery report assigns test/artifact proof to agents and on-screen evidence to humans |
| A3 | Structural and statistical gate classes in section 8 |
| A4 | Package fixture layout and explicit absence of fixture 2 in section 8 |
| A5 | Concrete CIR combinators and prohibition on untyped escape hatches in section 5 |
| A6 | Derived, rebuildable claim projection in section 6 |
| A7 | Neutral benchmark modes and budgeted evaluation in section 8 |
| A8 | Isolation engineering law and storage discipline in sections 3 and 7 |
| A9 | Default operational-plus-conditional-finance approval policy in section 10 |
| A10 | Medilink July 2025 and £26,087 outcome test in section 9 |
| A11 | R1–R9 order and parallel human workstream in sections 17 and 18 |
| A12 | Standard delivery-report contract and sign-off rule in sections 1 and 19 |
| A13 | Truth planes, identity, `PARTIAL`, runtime context, supersession, shared artifact hash, migration and Do Not list |
| A14 | Minimal early workflow controls and deferred dead-letter/observability work in section 14 |
| A15 | £100 monthly and £10 per-run Gemini limits in section 8 |

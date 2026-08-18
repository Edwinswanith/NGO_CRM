# Current architecture

This document describes the implemented application architecture. For the target contract-intelligence architecture and numbered release programme, see [Contract Intelligence v2 Architecture](ARCHITECTURE.md).

## System shape

```mermaid
flowchart LR
  U["Entra-authenticated staff"] --> R["React 19 application"]
  R -->|"Bearer token and strict JSON actions"| E["Express API"]
  E --> P["Role permission checks"]
  P --> V["Zod validation"]
  V --> M["MongoDB Atlas"]
  E --> B["Private R2 or Blob assets"]
  E --> W["Durable contract workflow"]
  W --> S["Hashed source-unit manifest"]
  S --> G["Pinned Gemini specialists"]
  G --> X["Deterministic reconciliation and citation checks"]
  E --> A["Append-only audit events"]
  A --> M
```

The Vite React client and Express API share one runtime and origin. Production uses Microsoft Entra Authorization Code with PKCE; the API validates the bearer token issuer, audience and signature, maps the immutable `oid` to a MongoDB user, and remains the authority for every permission. The `x-user-id` persona header exists only in explicitly enabled, non-production demo mode.

## Frontend

- `src/App.jsx` defines 16 routes and shared persona/toast state.
- `src/components/AppShell.jsx` owns the white desktop sidebar, responsive drawer navigation, global search and notification surfaces.
- `src/components/DataTable.jsx` and `src/components/RecordForm.jsx` provide reusable, accessible list and create/edit patterns.
- `src/lib/api.js` is the single API boundary.
- `src/lib/permissions.js` mirrors server grants for immediate UI feedback; the API re-checks all permissions.
- `src/pages/` groups organisation, project, engagement, membership, output/report and administration experiences.

Wide operational tables and the five-stage task board use contained horizontal scrollers on small screens. They do not cause page-level horizontal drift.

## Backend

- `server/index.mjs` starts the service and establishes the database connection.
- `server/app.mjs` configures Express and safe error responses.
- `server/api.mjs` provides health, persona, dashboard, search, generic resource and workflow-action endpoints.
- `server/auth.mjs` validates Entra access tokens and disables demo personas in Production.
- `server/assets.mjs` controls private direct uploads, malware clearance, evidence verification and signed downloads.
- `server/contract-router.mjs`, `server/delivery-router.mjs` and `server/report-intelligence-router.mjs` own strict contract, Gantt/event, workbook and report commands.
- `server/contract-source-manifest.mjs` accounts for each PDF page, DOCX paragraph/table and XLSX range while suppressing duplicate DOCX table text from LLM prompts; `server/gemini-specialist-agents.mjs` runs bounded batches across six narrow extractors; `server/contract-agent-pipeline.mjs` adds deterministic project dates, reconciles CRM identities, verifies citations and creates human questions.
- `server/validation.mjs` applies resource-specific Zod validation.
- `server/catalog.mjs` defines resources and the role-permission matrix.
- `server/seed.mjs` creates indexes and a realistic connected baseline dataset.

Records use stable string IDs to keep cross-collection references readable in the prototype. Deletes are soft archives. Every mutation creates an `auditEvents` record with the actor, action, resource, timestamp and status transition where relevant.

## Business safeguards

- Membership renewal appends a new membership period and retains prior periods.
- Evidence verification names the reviewer and updates the connected output.
- Reports with section blockers return `409` and cannot be approved.
- Approved reports increment their version and record the named approver.
- AI-assisted material remains reviewable; the product never silently marks it official.
- Contract extraction cannot materialise records until the accountable owner approves the current proposal version. Existing in-flight records can still use the legacy two-stage approval flow.
- Event photographs are excluded from reports unless verified, publication-consented and explicitly selected before the immutable snapshot.
- Dynamic and Medilink/UKSPF workbooks are generated from normalized CRM records and rejected when reconciliation or formula inspection fails.
- Read-only audit events cannot be edited through generic endpoints.

## Deployment boundary

`npm run build` creates the Vite client and the preserved Sites-compatible package. `api/index.mjs` exports the same Express application for Vercel, while `vercel.json` preserves API routing and React Router fallback navigation. MongoDB remains an external managed dependency, supplied at runtime through `MONGODB_URI`.

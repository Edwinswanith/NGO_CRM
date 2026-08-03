# Architecture

## System shape

```mermaid
flowchart LR
  U["Five staff personas"] --> R["React 19 application"]
  R -->|"JSON plus actor header"| E["Express API"]
  E --> P["Role permission checks"]
  P --> V["Zod validation"]
  V --> M["MongoDB Atlas"]
  E --> A["Append-only audit events"]
  A --> M
```

The Vite React client and Express API share one runtime and origin. The client sends the selected persona in `x-user-id`; the server resolves that user from MongoDB and remains the authority for every read and write permission.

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
- Read-only audit events cannot be edited through generic endpoints.

## Deployment boundary

`npm run build` creates the Vite client and the preserved Sites-compatible package. `api/index.mjs` exports the same Express application for Vercel, while `vercel.json` preserves API routing and React Router fallback navigation. MongoDB remains an external managed dependency, supplied at runtime through `MONGODB_URI`.

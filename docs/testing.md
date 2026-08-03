# Testing and persona validation

## Automated gate

The final `npm run test:all` run passed on 3 August 2026:

- 22 component/unit tests across three files
- 1 live demo-data coverage test across all 16 collections
- 10 integration tests against the configured MongoDB database
- production Vite build
- 4 Sites worker/package tests
- 1 Vercel routing/configuration test
- 38 automated checks in total, all passing

The demo-data gate validates the committed fixture and live MongoDB baseline, including representative field coverage, record counts, five personas, sector breadth, unique IDs and connected-record references. Integration coverage verifies database health, audited CRUD and archive, permission enforcement, task completion, evidence-to-output verification, historical membership renewal, blocked and successful report approval, campaign approval, automation recovery, controlled taxonomy rules and connected search.

The production build uses route-level code splitting plus dedicated React and icon chunks. No generated JavaScript chunk exceeds Vite's 500 kB warning threshold.

## Five-persona end-to-end review

Each journey was completed through the rendered interface against the live database, then the named QA records were removed and the baseline seed restored.

| Persona                                           | Primary goal                         | Journey exercised                                                                               | Result |
| ------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------- | ------ |
| Maya Patel, Programme & Project Manager           | Coordinate startup delivery          | Recorded a named weekly update and moved the project workspace directly to its update history   | Pass   |
| Eleanor Clarke, Membership & Relationship Manager | Maintain the member relationship     | Renewed LawDeck AI without losing its prior membership period and confirmed the decision note   | Pass   |
| Hannah Lewis, Impact & Reporting Officer          | Produce defensible impact reporting  | Verified evidence, confirmed the connected output transition and approved a blocker-free report | Pass   |
| Sam Reed, Operations & Data Administrator         | Keep data and automations controlled | Added a controlled taxonomy term, recovered a paused automation and verified both audit entries | Pass   |
| Aisha Hussain, Events & Communications Manager    | Deliver outreach and events          | Created an event and approved a campaign for scheduling                                         | Pass   |

The permission boundary was also checked from Eleanor's session: project creation was disabled in the interface with an explanatory label, and the server rejects equivalent unauthorised writes.

## UI and UX checks

- All 16 routes loaded at 1536 × 1024 with consistent light navigation, hierarchy, card anatomy, tables, status colours and action placement.
- All 16 routes were rechecked at 390 × 844 with no page-level horizontal overflow.
- Wide tables and the task board remain independently scrollable on mobile.
- Mobile navigation opens, exposes the active route and closes from both dismissal controls.
- Primary create/action drawers across all modules submit, preserve entered values, focus the first field, close with Escape and report validation errors correctly.
- Global search, filters, persona switching and notifications were exercised.
- Browser console review returned no warnings or errors.

The final persona pass found and fixed shared-component and workflow defects: fractional progress labels, mixed number/text status punctuation, inactive workspace tabs, stale administration audit history, missing project update and renewal confirmation flows, duplicate membership wording, raw report owner IDs and unnecessary event-date entry friction.

## Reproducible commands

```bash
npm run test
npm run test:demo-data
npm run test:integration
npm run build
npm run test:sites
npm run test:vercel
npm run cleanup:qa
```

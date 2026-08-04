# Visual and UX QA

## Approved reference

The implementation is grounded in the approved V3 light screen set at:

`/Users/edwinswanith/Documents/NGO CRM/screen-concepts-prd-v3-light/`

The reference rules carried into every module are:

- white sidebar and header; no dark application surfaces
- cool-grey page canvas with white record cards
- navy information hierarchy and line icons
- teal primary actions and pale-teal active navigation
- compact operational density suitable for a staff CRM
- explicit status, source, evidence, blocker and approval language

## Evidence set

The final dated evidence set is in `design-qa-evidence/audit-2026-08-03-final/`:

- `final-desktop/01-overview.png` through `16-administration.png`: every routed desktop screen at 1536 × 1024
- `final-mobile/01-overview.png` through `16-administration.png`: every routed mobile screen at 390 × 844
- `final-desktop/desktop-contact-1.jpg` and `desktop-contact-2.jpg`: desktop review sheets
- `final-mobile/mobile-contact-1.jpg` and `mobile-contact-2.jpg`: mobile review sheets
- `personas/01-maya-project-update.png` through `07-aisha-campaign-approved.png`: accepted transaction states from the five-persona review
- `personas/persona-contact-sheet.jpg`: five-persona evidence overview

The source and implementation overview were compared side by side at 1536 × 1024. The final build matches the selected screen's shell, spacing rhythm, card and table hierarchy, light surfaces, teal active state and restrained status palette. Live seeded counts differ intentionally from static mock data.

## Senior design review

| Check                                                          | Result |
| -------------------------------------------------------------- | ------ |
| Dark backgrounds removed from all product screens              | Pass   |
| Sidebar, header, cards and borders consistent across modules   | Pass   |
| Typography, density and primary action hierarchy coherent      | Pass   |
| Projects and membership use the same connected-record language | Pass   |
| Evidence, reporting blockers and named approval are visible    | Pass   |
| Forms have labels, required states, errors and focus treatment | Pass   |
| Empty, loading, permission and failure states are represented  | Pass   |
| Mobile page width contained on all 16 routes                   | Pass   |
| Mobile menu and contained horizontal scrollers work            | Pass   |
| Browser console clean in final desktop state                   | Pass   |

## Flow review

The core delivery chain is functional:

```mermaid
flowchart LR
  O["Organisation"] --> C["Programme case"]
  C --> P["Project"]
  P --> T["Tasks and interventions"]
  T --> OUT["Output"]
  OUT --> E["Evidence verification"]
  E --> R["Report approval"]
  O --> M["Membership and renewal history"]
  O --> N["Introductions and events"]
```

The five-persona review confirms that each role can complete its primary journey and encounters clear, non-destructive boundaries outside its authority. No critical UI, UX, data-integrity or permission blocker remains in the reviewed prototype scope.

## Report generation redesign QA — 4 August 2026

### Visual truth and implementation evidence

The redesigned flow was compared against the approved light reporting screens, not against an invented visual direction.

Reference screens:

- `design-qa-evidence/report-flow-audit-2026-08-04/05-approval-blocked.png`
- `design-qa-evidence/report-flow-audit-2026-08-04/06-approved-no-export.png`

Final implementation evidence:

- `design-qa-evidence/report-generation-implementation-2026-08-04/04-report-source-step.png` — scoped source selection
- `design-qa-evidence/report-generation-implementation-2026-08-04/08-report-draft-editor.png` — editable, source-aware narrative
- `design-qa-evidence/report-generation-implementation-2026-08-04/09-approved-report-export.png` — approved report and PDF export
- `design-qa-evidence/report-generation-implementation-2026-08-04/11-report-mobile-passed.png` — mobile flow after containment fix
- `design-qa-evidence/report-generation-implementation-2026-08-04/12-report-review-passed.png` — final desktop review state
- `design-qa-evidence/report-generation-implementation-2026-08-04/13-report-setup-final.png` — final stage-aware setup and quality gate

The desktop comparisons used a 1280 × 720 CSS-pixel viewport and 1280 × 720 screenshots at device scale 1. The mobile comparison used a 390 × 844 CSS-pixel viewport and 390 × 844 screenshot at device scale 1.

### States reviewed

- Funder report in review, with three explicit blockers and a disabled approval action.
- Board report approved, versioned and ready for a real PDF export.
- Temporary project report taken through source selection, draft generation, review, approval and submission before being removed from the database.
- Desktop and mobile versions of the same workflow, including the five-step reporting navigation.

### Primary interaction evidence

| Journey or control                                                    | Result           |
| --------------------------------------------------------------------- | ---------------- |
| Purpose → scope → source wizard                                       | Pass             |
| Source suggestions restricted to the selected project or relationship | Pass             |
| Create a report from the UI                                           | Pass             |
| Generate five source-aware section drafts                             | Pass             |
| Edit section narrative and owner, then save                           | Pass             |
| Block approval while required checks remain open                      | Pass             |
| Resolve blockers with an auditable resolution note                    | Pass             |
| Approve a complete report and create a new version                    | Pass             |
| Download a generated PDF with source register and approval record     | Pass             |
| Mark an approved report as submitted                                  | Pass             |
| Mobile page containment at 390 px (`scrollWidth` = `clientWidth`)     | Pass             |
| Browser console in the final report state                             | Pass — no errors |

### Five-persona permissions review

| Persona                           | Review and submit | Download approved PDF | Result |
| --------------------------------- | ----------------: | --------------------: | ------ |
| Programme & Project Manager       |               Yes |                   Yes | Pass   |
| Membership & Relationship Manager |                No |                   Yes | Pass   |
| Events & Communications Manager   |                No |                   Yes | Pass   |
| Impact & Reporting Officer        |               Yes |                   Yes | Pass   |
| Operations & Data Administrator   |               Yes |                   Yes | Pass   |

The boundaries above were tested by switching personas in the running application. Read-only users can inspect and export approved work without being shown approval or submission controls.

### Findings incorporated

- **P1 — unrelated source suggestions:** the first pass mixed unrelated membership and portfolio records into a project report. The source matcher now returns exact records connected to the selected scope.
- **P1 — misleading blocker total:** the review step initially counted failed rules rather than the concrete work a user needed to resolve. It now displays the literal blocker count.
- **P2 — static guidance:** the setup page previously showed the same next action at every stage. Guidance now changes from source review, to draft generation, to blocker resolution, to export.
- **P2 — mobile workflow clipping:** the horizontal five-step workflow clipped on a 390 px screen. It now becomes a contained vertical workflow on narrow viewports.

No P0, P1 or P2 finding remains open. A future P3 enhancement could add a source-type filter when a selected scope contains a very large record catalogue.

### Fidelity surfaces

- **Typography:** Inter family, existing type scale and weight hierarchy retained.
- **Spacing and layout:** compact operational density, existing shell measurements, white cards and cool-grey canvas retained.
- **Colour and tokens:** navy hierarchy, teal actions, pale-teal selection and restrained semantic colours retained; no dark product background was introduced.
- **Assets and icons:** existing Connected Growth Lab branding retained; Phosphor icons used consistently; no decorative AI-generated assets added.
- **Copy and content:** every step states the decision, the evidence needed and the next action in plain language. AI-assisted text is visibly provisional until a named reviewer approves it.

final result: passed

## Responsive resolution QA — 4 August 2026

### Scope and visual truth

This pass focused on the two priority workflows—Gantt planning and report generation—while also validating the shared application shell, navigation and data-table containment.

Approved visual sources:

- `/Users/edwinswanith/Documents/NGO CRM/screen-concepts-prd-v3-light/desktop/48-project-plan-timeline.png` — 1536 × 1024
- `/Users/edwinswanith/Documents/NGO CRM/screen-concepts-prd-v3-light/desktop/61-report-readiness.png` — 1536 × 1024

Final implementation evidence:

- `design-qa-evidence/responsive-audit-2026-08-04/20-gantt-macbook-air-final.jpg` — native 1280 × 720 laptop viewport
- `design-qa-evidence/responsive-audit-2026-08-04/21-reports-macbook-air-final.jpg` — native 1280 × 720 laptop viewport
- `design-qa-evidence/responsive-audit-2026-08-04/15-gantt-1024-after.jpg` — 1024 × 720 contained viewport
- `design-qa-evidence/responsive-audit-2026-08-04/14-gantt-breakpoint-901-after.jpg` — corrected 901 × 720 breakpoint
- `design-qa-evidence/responsive-audit-2026-08-04/16-gantt-390-after.jpg` — 390 × 720 mobile viewport
- `design-qa-evidence/responsive-audit-2026-08-04/17-reports-390-after.jpg` — 390 × 720 mobile viewport
- `design-qa-evidence/responsive-audit-2026-08-04/19-gantt-320-after.jpg` — minimum 320 × 720 viewport
- `design-qa-evidence/responsive-audit-2026-08-04/18-mobile-navigation-open.jpg` — mobile navigation interaction

The in-app browser ran at device pixel ratio 2. Screenshots were normalized to CSS-pixel dimensions and saved at 1280 × 720. The bounded viewport captures show the tested child width and exact `clientWidth / scrollWidth` measurements in the right-side QA panel. The temporary viewport harness was removed after testing and is not part of the product build.

### Resolution matrix

| CSS viewport | Shell behaviour | Gantt containment | Report containment | Result |
| ------------ | --------------- | ----------------- | ------------------ | ------ |
| 1280 × 720   | Fixed sidebar   | Page 1280 / 1280; chart 994 / 1040 | Page 1280 / 1280; table 994 / 994 | Pass |
| 1024 × 720   | Overlay sidebar | Page 1024 / 1024; chart 974 / 1040 | Responsive table pattern retained | Pass |
| 901 × 720    | Overlay sidebar | Page 901 / 901; chart 851 / 1040 | Responsive table pattern retained | Pass |
| 768 × 720    | Overlay sidebar | Contained horizontal chart scroll | Two-column report metrics and contained table | Pass |
| 390 × 720    | Mobile stack    | Page 390 / 390; chart 360 / 1040 | Page 390 / 390; table 360 / 720 | Pass |
| 320 × 720    | Minimum stack   | Page 320 / 320; chart 290 / 1040 | Single-column metric cards and contained table | Pass |

The 1280 × 720 native viewport closely represents the usable browser area on a 13-inch MacBook Air. Wider displays remain centred by the existing 1560px content maximum, while narrower displays progressively move the sidebar off-canvas, stack primary actions and contain dense data inside explicit horizontal scrollers.

### Interaction and accessibility checks

| Check | Result |
| ----- | ------ |
| Mobile menu opens over a scrim and preserves all 12 modules | Pass |
| Mobile navigation exposes a visible close control | Pass |
| Project tabs remain horizontally reachable at 320px | Pass |
| Gantt view, owner and date controls reflow without page overflow | Pass |
| Gantt timeline retains its own horizontal scroll region | Pass |
| Report metrics move from four columns to two and then one | Pass |
| Report portfolio table retains an independent horizontal scroll region | Pass |
| Primary action buttons remain full-width on narrow screens | Pass |
| Compact search control retains the accessible name `Search everything` | Pass |
| Mobile icon and Gantt filter targets receive larger compact-screen hit areas | Pass |

Screenshot inspection confirms responsive reflow, target visibility and semantic labels. It does not by itself prove full WCAG compliance or every operating-system text-scaling combination; keyboard, focus and labelled-control behaviour are additionally covered by the existing product QA and semantic DOM inspection.

### Comparison history

- **P2 — clipped Gantt action at 901px:** `12-gantt-breakpoint-901-before.jpg` shows the fixed sidebar consuming enough width to clip the `Add milestone` action. The compact navigation breakpoint now activates at 1024px, returning the full content width. `14-gantt-breakpoint-901-after.jpg` shows the complete toolbar with `page overflow: no`.
- **P2 — compact search lost its visible text:** between 1025px and 1240px the search label is visually hidden to save space. The trigger now retains the explicit accessible name `Search everything`.
- **P2 — small mobile control targets:** compact Gantt filter buttons and shell icon buttons were increased on narrow screens without changing desktop density.

No actionable P0, P1 or P2 issue remains. Browser screenshots, DOM snapshots and containment measurements all agree that the page itself does not overflow at the tested breakpoints; only the intentionally dense Gantt and table regions scroll horizontally.

### Required fidelity surfaces

- **Typography:** Inter, weight hierarchy and existing responsive wrapping are preserved; no text overlaps or truncates a primary action.
- **Spacing and layout:** desktop density stays unchanged at 1280px, with progressive stacking at 1024px, 680px and 420px.
- **Colours and tokens:** the approved light shell, navy hierarchy, teal actions and semantic schedule colours remain unchanged at every width.
- **Image quality:** supplied Connected Growth Lab and Good Growth UK assets stay sharp and proportionally contained; no replacement or CSS approximation was introduced.
- **Copy and content:** labels, workflow guidance, schedule details and report stages remain readable and semantically identical across resolutions.

final result: passed

## Gantt planning redesign QA — 4 August 2026

### Visual truth and implementation evidence

The Gantt workspace was built from the approved V3 light reference rather than a new visual direction.

Reference screen:

- `/Users/edwinswanith/Documents/NGO CRM/screen-concepts-prd-v3-light/desktop/48-project-plan-timeline.png`

Final implementation evidence:

- `design-qa-evidence/gantt-implementation-2026-08-04/03-gantt-plan-final.jpg` — final desktop viewport
- `design-qa-evidence/gantt-implementation-2026-08-04/04-gantt-plan-final-full-page.jpg` — final full-page state

The approved reference is 1536 × 1024. The in-app browser evidence was captured at a 1280 × 720 CSS-pixel viewport with device scale 2. Because the browser viewport could not be resized to the source dimensions, the comparison was made region by region across the shell, project header, tabs, controls, timeline header, labels, bars, milestones and semantic states. No false pixel-for-pixel claim is made.

### State reviewed

- Diagnostic adoption plan viewed by Maya Patel, Programme & Project Manager.
- Timeline view from 3 August to 30 September 2026.
- Seven schedule items, two milestones, six dependency links and one completed item.
- Baseline version 1 dated 31 July 2026.
- Two schedule items requiring attention.
- Page width contained at 1280 px (`scrollWidth` = `clientWidth`); the wider timeline remains inside its own horizontal scroller.

### Primary interaction evidence

| Journey or control                                                  | Result |
| ------------------------------------------------------------------- | ------ |
| Open a project directly in Plan view                               | Pass   |
| Switch between Timeline, Workstreams and Milestones                 | Pass   |
| Filter the plan by owner                                            | Pass   |
| Add a deliverable or milestone with named ownership and dates       | Pass   |
| Add more than one predecessor dependency                            | Pass   |
| Edit progress and semantic status                                   | Pass   |
| Reject a self-dependency or an end date before the start date       | Pass   |
| Create a versioned schedule baseline                                | Pass   |
| Preserve actor and timestamp data in the audit trail                | Pass   |
| Hand the project scope into the report setup wizard                 | Pass   |
| Prefill project report name, audience, reporting period and scope   | Pass   |
| Include schedule, milestone, dependency and attention counts in draft narrative | Pass   |

### Five-persona permissions review

| Persona                           | View plan | Edit plan | Create baseline | Use in report | Result |
| --------------------------------- | --------: | --------: | --------------: | ------------: | ------ |
| Programme & Project Manager       |       Yes |       Yes |             Yes |           Yes | Pass   |
| Membership & Relationship Manager |       Yes |        No |              No |            No | Pass   |
| Events & Communications Manager   |       Yes |        No |              No |            No | Pass   |
| Impact & Reporting Officer        |       Yes |        No |              No |           Yes | Pass   |
| Operations & Data Administrator   |       Yes |       Yes |             Yes |           Yes | Pass   |

The matrix was exercised by switching all five seeded personas in the running product. Read-only personas retain visibility of delivery status without seeing controls that exceed their authority.

### Findings incorporated

- **P2 — semantic bar fidelity:** the first pass used one colour rule for every workstream. Complete work is now teal, schedule risk is amber, blocked work is coral, in-progress delivery is blue and commercial activity is purple.
- **P2 — milestone placement:** milestone diamonds were initially centred at the bar start. They now terminate at the milestone date and remain legible when the date is clipped by the visible range.
- **P2 — schedule comprehension:** the final chart adds an explicit Today label, consistent `Sep` labels, progress text for in-flight work and literal dependency names under each item.
- **P2 — permission-aware report handoff:** Membership and Events personas could initially open report creation from the plan. The handoff is now limited to roles with report-write permission.
- **P2 — stale local API process:** the first UI transaction reached an older dev server that did not recognise schedule actions. Restarting the server against the current backend resolved the issue; the final API and UI transaction suite passes.

No P0, P1 or P2 finding remains open. A future P3 enhancement could add controlled drag-to-reschedule after the organisation agrees how approval, dependency impact and audit confirmation should work.

### Connected planning and reporting flow

```mermaid
flowchart LR
  P["Project scope"] --> G["Gantt plan"]
  G --> D["Owners, dates and dependencies"]
  D --> B["Versioned baseline"]
  B --> Q["Schedule health and attention items"]
  Q --> R["Prefilled project report"]
  R --> S["Scoped evidence and source register"]
  S --> A["Named review and approval"]
  A --> X["PDF export and submission"]
```

### Fidelity surfaces

- **Typography and density:** the existing Inter hierarchy and compact operational layout were retained.
- **Shell and surfaces:** white sidebar, white header, cool-grey canvas and white timeline card match the approved light product language; no dark application surface was introduced.
- **Colour and hierarchy:** teal remains the primary action and selected state, with restrained blue, amber, coral and purple used only to clarify schedule meaning.
- **Controls and icons:** existing button, tab, filter and drawer patterns were reused; Phosphor icons provide consistent line weight.
- **Planning language:** every item shows a clear type, named owner, date span, status, progress and dependencies where relevant.
- **Reporting handoff:** the Gantt plan is not an isolated chart; its schedule facts flow into the evidence-backed report workflow and remain provisional until named approval.

final result: passed

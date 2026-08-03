# Database and API

## Database

The configured database is `connected_growth_lab`. It contains 16 collections:

| Area                  | Collections                                         |
| --------------------- | --------------------------------------------------- |
| Identity and controls | `users`, `automations`, `auditEvents`               |
| Controlled vocabulary | `taxonomies`                                        |
| Relationship CRM      | `organisations`, `memberships`, `introductions`     |
| Delivery              | `programmes`, `programmeCases`, `projects`, `tasks` |
| Engagement            | `events`, `campaigns`                               |
| Impact and reporting  | `outputs`, `evidence`, `reports`                    |

Key indexes cover unique user email, unique organisation company number, unique organisation membership, unique taxonomy category/value pairs, project health/manager, task owner/status/due date, evidence status/output, report owner/status and reverse-chronological audit history.

The seeded baseline contains five staff users, seven organisations, three programmes, three programme cases, five projects, ten tasks, six memberships, four events, three campaigns, three introductions, four outputs, four evidence records, four reports, five taxonomy terms, four automations and one baseline audit event.

The fixture includes representative values for core fields and lifecycle-only fields, including a named project update, completed task, closed membership period, renewal decision, campaign approval, evidence verification and approved report. The automated demo-data contract also validates unique IDs and every cross-collection reference before release.

## API surface

| Method and path                           | Purpose                                  |
| ----------------------------------------- | ---------------------------------------- |
| `GET /api/health`                         | Database connectivity and service health |
| `GET /api/session/personas`               | Available staff personas                 |
| `GET /api/dashboard`                      | Role-specific dashboard summary          |
| `GET /api/search?q=`                      | Connected record search                  |
| `GET /api/:resource`                      | Filtered resource list                   |
| `POST /api/:resource`                     | Validated record creation                |
| `GET /api/:resource/:id`                  | Single active record                     |
| `PATCH /api/:resource/:id`                | Validated partial update                 |
| `DELETE /api/:resource/:id`               | Soft archive                             |
| `POST /api/:resource/:id/actions/:action` | Controlled workflow transition           |

Supported workflow actions are `tasks/complete`, `evidence/verify`, `memberships/renew`, `reports/approve`, `automations/toggle` and `campaigns/approve`.

## Role model

| Persona role                      | Write scope                                               |
| --------------------------------- | --------------------------------------------------------- |
| Programme & Project Manager       | All resources                                             |
| Membership & Relationship Manager | Organisations, memberships, tasks and introductions       |
| Impact & Reporting Officer        | Outputs, evidence, reports and tasks                      |
| Operations & Data Administrator   | All resources                                             |
| Events & Communications Manager   | Events, campaigns, tasks, organisations and introductions |

All five roles can read connected records. Both the interface and API communicate unavailable actions, but only the API permission check is authoritative.

## Credential handling

The live connection string is stored only in ignored `.env.local`. `.env.example` contains a placeholder. Credentials are not present in the seed, tests, screenshots or documentation. Rotate the database password before a production launch and place secrets in the chosen hosting platform's secret manager.

# GitHub and Vercel deployment

## Repository boundary

Use this application directory as the Git repository root:

`/Users/edwinswanith/Documents/NGO CRM/connected-growth-platform`

Do not initialise or push the parent `NGO CRM` directory. It contains design and research material that is not part of the deployable application.

## Before the first push

1. Rotate the MongoDB password that was shared during development.
2. Confirm `.env.local`, `.vercel/`, `node_modules/`, build output and local test output remain ignored.
3. Run `npm run test:all`; this includes the live demo-data coverage check. Confirm the clean baseline with `npm run seed` followed by `npm run cleanup:qa`.
4. Review the application locally before connecting the GitHub repository.

## Vercel project settings

The repository includes `vercel.json` and `api/index.mjs`, so the expected settings are already encoded:

- framework: Vite
- build command: `npm run build`
- output directory: `dist/client`
- API runtime: the exported Express application in `api/index.mjs`
- SPA fallback: application routes rewrite to `index.html`

Add `MONGODB_URI` in Vercel Project Settings → Environment Variables for Preview and Production. Do not paste the connection string into repository files. MongoDB Atlas must also permit connections from the Vercel runtime.

## Security gate before a public URL

The five-persona switch is a prototype role simulator, not authentication. Until real sign-in and session enforcement are added, use Vercel Deployment Protection and treat the deployment as a controlled client review environment. Do not expose the writable Atlas-backed prototype as an unrestricted public production service.

## Deployment verification

After the first preview deployment, verify:

1. `/api/health` reports a healthy database connection.
2. Direct navigation and refresh work on `/projects/proj-diagnostic`, `/membership/mem-cardiasense` and `/reports/rep-funder`.
3. A controlled create/update transaction persists after refresh.
4. An unauthorised persona receives a disabled UI action and a server-side `403` for the equivalent API write.
5. Vercel Function logs contain no secret values or connection-string output.

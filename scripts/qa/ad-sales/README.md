# Ad Sales financial-integrity browser regression

`finance-e2e.cjs` exercises the actual Next.js checkout, Finance editor, linked
deal editor, reschedule/cancellation and mobile flow using Playwright. Prisma
only creates the offline ownership, catalog and account fixtures and checks
persisted financial rows. Sale/payment mutations go through the application UI;
Dashboard and channel analytics are read from their actual API endpoints.

## Local-only execution

- Provision a **disposable localhost PostgreSQL database** named
  `ad_sales_qa_*` and apply the current Prisma schema to it. Never point this
  test at development business data or production. Provide the connection in
  the private process environment as `AD_SALES_QA_DATABASE_URL`; do not paste a
  credential-bearing URL in command history or logs.
- Build the API (`pnpm --filter api build`). Start its compiled `dist/main.js`
  in an isolated temporary working directory (not the repository env-file
  location), with `DATABASE_URL` set to that same disposable DB, port 4000,
  freshly generated JWT and bot-encryption test secrets, no real Telegram
  tokens or MTProto session, and `FRONTEND_URL=http://localhost:3000`.
- Start the web host on localhost:3000 with
  `NEXT_PUBLIC_API_URL=http://localhost:4000/api`.
- From the repository root execute:

  ```sh
  node scripts/qa/ad-sales/finance-e2e.cjs
  ```

  On systems without Chrome at the default macOS path, set
  `QA_CHROMIUM_EXECUTABLE` to the local Chromium/Chrome executable.
- A successful run prints JSON with `status: "PASS"` and all four scenario
  results. The script rejects non-localhost/non-scratch database URLs and blocks
  non-local browser network requests. Its synthetic channels have automatic
  sync disabled; checkout posts are intentionally disabled, so no actual
  Telegram messages are generated. Each run registers a unique synthetic
  workspace, and repeat execution does not depend on previous test data.
- Always stop both local hosts and drop the disposable database after completing
  QA, including failed runs. Use only the dedicated scratch DB; never delete
  records from a business database to clean up this test.

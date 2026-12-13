# Owner-flow browser scenarios (E2E)

Browser tests of the owner's key flows against a **disposable localhost
`e2e_*` database** (never production, never a business database). They run in CI
on every pull request (`e2e-owner-flows` job) and a failure blocks the merge once `e2e-owner-flows` is marked a required check in branch protection.

## Run locally

```sh
# 1. Disposable DB + schema (name must match e2e_*; localhost only)
export E2E_DATABASE_URL="postgresql://<user>@127.0.0.1:<port>/e2e_owner_flows"
DATABASE_URL="$E2E_DATABASE_URL" pnpm db:deploy:safe
# 2. Builds the stack serves (web must be built against the local API)
pnpm --filter api build
NEXT_PUBLIC_API_URL=http://localhost:4000/api pnpm --filter web build
# 3. Start API :4000 + web :3000, run scenarios, stop both
pnpm test:e2e            # all scenarios
pnpm test:e2e vp         # only scenario files whose name contains "vp"
```

Needs Google Chrome (`QA_CHROMIUM_EXECUTABLE` overrides the path; CI uses
`/usr/bin/google-chrome`). `E2E_DEBUG=1` prints page text when a scenario fails.

## How it works

- `scripts/qa/e2e/stack.mjs` starts the built API/web with throwaway secrets and
  no Telegram credentials, then runs `run.cjs`.
- `run.cjs` runs each `scenarios/*.cjs` in its own synthetic workspace: unique
  marker `e2e-<slug>-<hex>`, offline channel fixtures (autosync off, dormant
  integration, no tokens), browser network limited to localhost (the API/web hosts are not sandboxed; startup rate-sync tasks may reach public rate APIs). After the scenario the
  workspace is deleted (cascade) and the runner asserts it is gone.
- `lib/harness.cjs` – DB guard, workspace/browser setup, date picker, cleanup.
  `lib/ad-sales.cjs` – ad-sale checkout and Finance → deal helpers.

## Scenarios

| Scenario | Covers |
|---|---|
| `vp-create-edit` | VP draft created in the UI on a chosen channel; reopened with saved values |
| `ad-multi-channel` | One ad sale on two channels; one placement rescheduled, payment/revenue unchanged |
| `deal-transaction` | Deal receipt shown in Finance; amount edited from the linked deal, ledger follows |
| `groshly-recurring-payment` | Existing payment moved to another account and marked required; database and reopened editor agree after a cold-cache reload |

The Groshly scenario seeds a dormant bot, a profile, two accounts and a
future recurring payment in its disposable workspace. A one-time browser
transfer establishes the real session without Telegram. Run it on its own with
`pnpm test:e2e groshly-recurring-payment`.

## Adding a scenario for a fixed bug

Add `scenarios/<name>.cjs` exporting `{ slug, name, fixtures?, run(ctx) }`.
`ctx` gives `page`, `db` (Prisma, for asserting persisted rows), `channels`,
`account`, `marker`, `readApi(path)`. Drive mutations through the UI and assert
persisted rows. Every fixed bug from `docs/ROADMAP.md` adds its scenario here.

## Cost

One job per PR (~6–8 min of Linux runner: install, API build, web build,
scenarios ~30 s). Not run on pushes to `main`.

## Backlog (next PRs)

Full VP edit/activation (promo + tracking link), ad edit, campaign link,
rescheduling, and Groshly refund/debt transactions.
Known gap: updating a saved VP draft from the UI (`Update`) stays blocked by
form validation even with promo/link/post title filled; investigate separately.

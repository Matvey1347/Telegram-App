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
pnpm --filter @telegram-system/finance-web build
# Ports 3000/3001 busy? Set E2E_WEB_PORT / E2E_GROSHLY_PORT (default 3000 / 3001).
# Port 4000 busy by another local API? Set E2E_API_PORT=<free port> for BOTH the web
# build and the run (default 4000, as in CI):
#   NEXT_PUBLIC_API_URL=http://localhost:$E2E_API_PORT/api pnpm --filter web build
# 3. Start API (:4000 or E2E_API_PORT) and web :3000 (Groshly :3001 for the refund), then run and stop
pnpm test:e2e            # all scenarios
pnpm test:e2e vp         # only scenario files whose name contains "vp"
pnpm test:e2e groshly-partial-refund
```

Needs Google Chrome (`QA_CHROMIUM_EXECUTABLE` overrides the path; CI uses
`/usr/bin/google-chrome`). `E2E_DEBUG=1` prints page text when a scenario fails.

## How it works

- `scripts/qa/e2e/stack.mjs` starts the built API/web with throwaway secrets and
  no Telegram credentials, then runs `run.cjs`.
- The harness never trusts a port by number alone: before any registration it
  requires `E2E_API_PID` (set by `stack.mjs`) and that every listener on the API
  port is that process (`lib/api-guard.cjs`, read from `/proc` on Linux and `lsof` elsewhere, no
  HTTP request sent; Linux avoids `lsof`, which misses Next's `next-server (v16.x)`
  process title). A foreign server on the port, an unreadable owner or a missing owner fails
  the run before any mutation. `stack.mjs` also requires the web build to embed
  exactly `http://localhost:<E2E_API_PORT>/api` (another port, `127.0.0.1`, or no
  baked URL is refused). The scenario browser only reaches origins of servers the
  stack started and verified by pid (API, web, and Groshly only when the run
  includes a Groshly scenario); `/api` paths only on the API origin (a scenario's
  own `page.route` proxy to the API, like the Groshly finance proxy, runs first).
  Any other local request, including same-origin `/api` on the web port, is
  aborted and fails the scenario, whatever the web bundle contains. Run scenarios only through `pnpm test:e2e`, not `run.cjs`
  directly. Tests: `node --test scripts/qa/e2e/*.test.mjs` (part of `test:tooling`).
- `run.cjs` runs each `scenarios/*.cjs` in its own synthetic workspace: unique
  marker `e2e-<slug>-<hex>`, offline channel fixtures (autosync off, dormant
  integration, no tokens), browser network limited to localhost (the API/web hosts are not sandboxed; startup rate-sync tasks may reach public rate APIs). After the scenario the
  workspace is deleted (cascade) and the runner asserts it is gone.
- `lib/harness.cjs` – DB guard, workspace/browser setup, date picker, cleanup.
  `lib/ad-sales.cjs` – ad-sale checkout and Finance → deal helpers.

## Scenarios

| Scenario | Covers |
|---|---|
| `vp-create-edit` | Create and reopen a VP draft on a simulated channel. Clear its post and click Update to verify that validation preserves the original draft. Then edit the title and post and click Save draft. After reload, the same draft shows both edits, stays in Draft, and has no placements or scheduling job. |
| `vp-add` | Started VP (one post published, one still scheduled): Add partner post (own format, text in its own editor) → Update goes through the single save route (`PATCH`), the plan stays ACTIVE and no stray post is created. |
| `vp-move` | Same started VP: moving the still-scheduled post sends the save (Telegram takes the move or reports a channel it refused); the screen shows words, never a `telegramPosts.*` / `CROSS_PROMOTION_*` key. |
| `lead-agent-plan` | AI → Agents: channels on autopilot are listed; agreeing with a plain plan line or declining one starts nothing; only «Agree and start» creates the run of the publication agent. No horizontal overflow at 390 and 1440 px. |
| `ad-multi-channel` | One ad sale on two channels; one placement rescheduled, payment/revenue unchanged |
| `deal-transaction` | Deal receipt shown in Finance; amount edited from the linked deal, ledger follows |
| `v2-sale-multi-channel`, `v2-sale-deal` | The two scenarios above with the sale made in the step window of the v2 design; the stored sale, placements, receipt and ledger are checked by the same assertions |
| `v2-sale-who-step` | «Who bought it?» of the v2 sale window at 1440 and 390 px: the measured places of «What was sold», «Origin» and «Sold by» (one line on a computer; two on a phone, the seller across the whole second one); a recent buyer, a known username without "@" and a new name. Nothing is recorded. |
| `calendar-import-narrow` | Russian UI: at 1440px the Import and Calendar header buttons share a row; at 390px the calendar import modal has no horizontal overflow before and after a two-post plan loads |
| `v2-new-address` | With the old design saved, `/new/<page>` opens the new one: menu links, settings shortcuts, AI tab query parameters, reload, Back, server redirects, a page with an id, a plain in-app address, sign-in and its return path all keep `/new`; `/old/<page>` and plain addresses show the old design. |
| `v2-shell` | New design at 390 and 1440 px: theme inside the currency and language popover changes the page and is kept after reload; notifications open as the big sheet on a phone and as the side panel on desktop; the account is in the bar and in the menu; AI under Operations, its four tabs and Analytics; the menu collapses and stays collapsed. |
| `v2-channel-card` | At 390px the setup and "⋮" buttons of a channel card are at least 44px each and do not overlap. A member without `channels.editAny` finds no settings on the card, in its menu, or on the channel page opened from the menu and by its address. |
| `v2-channel-money` | New design, both themes, 390 and 1440 px: spent in red and earned in green on one line, payback across the card with the ads left, cards of different height packed in columns with the Tab key in the order of the list, a bare round photo, names without emoji, a small add button, the same figures on the network. Sorting both ways keeps unknown figures last. The fields of «Different per channel» in the VP window are 46px high. |
| `v2-field-rows` | New design, both themes, 390 and 1440 px: in the account, category, network, hypothesis and promo windows every label stands in the border, the emoji and the name are one row of 46px, and the fields have names. The emoji of an account and a promo is saved, replaced and removed; the required name gets the focus; Enter saves. |
| `campaign-link` | Create an ad campaign on a channel with an existing invite link, then edit its amount; the link stays attached and no second campaign appears. Registering a new link needs Telegram (MTProto), so the link row is seeded. |
| `groshly-partial-refund` | Partial reimbursement against a shared purchase preserves the original amount, creates one repayment, and credits the account after a cold-cache reload |
| `groshly-debt` | Lend money in Groshly with the cash movement recorded, then settle the whole debt; debt is settled, ledger has two entries and the account returns to its opening balance |
| `groshly-recurring-payment` | Existing payment moved to another account and marked required; database and reopened editor agree after a cold-cache reload |
| `crm-lead-terms-by-status` | At 1440 and 390 px a client's price per lead and channels are shown in the chat panel and the client card only in «Заливы», appear and disappear with the status, and keep their stored values when the card is saved without them; the classic card never shows them |
| `crm-delete-for-good` | CRM inbox (Russian): Delete conversation warns that the chat leaves Nexeloq and stays in Telegram, offers no "for the other person" choice; after confirmation the conversation and its messages are gone, the ad client and its sale stay, the chat stays away after a reload. CRM settings → Deleted conversations lists it; Allow again empties the list and marks the block as allowed. |

The Groshly scenarios use a dormant bot and a one-time browser transfer to
establish the real session without Telegram. The refund scenario uses the
standalone Groshly web host with the local API. Open the $100 purchase in
Transactions, record a $25 repayment against the $60 debt, then reload
Transactions. The purchase still shows $100, the repayment preview shows $35
remaining, and the account balance is $125.

## Adding a scenario for a fixed bug

Add `scenarios/<name>.cjs` exporting `{ slug, name, fixtures?, run(ctx) }`.
`ctx` gives `page`, `db` (Prisma, for asserting persisted rows), `channels`,
`account`, `marker`, `readApi(path)`. Drive mutations through the UI and assert
persisted rows. Every fixed bug from `docs/ROADMAP.md` adds its scenario here.

## Cost

One job per PR (~6–8 min of Linux runner: install, API build, web build,
scenarios ~30 s). Not run on pushes to `main`.

## Backlog (next PRs)

Full VP edit/activation (promo + tracking link); link registration against a
Telegram test double.

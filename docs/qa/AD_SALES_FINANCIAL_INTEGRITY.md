# Ad Sales financial integrity — release and repair runbook

**Status:** local candidate only. No production data repair, migration, push, deployment, or Telegram publication was performed.

## ROOT CAUSES

- `telegram-ad-sales-payments.ts` and the checkout use case created a cash receipt with `Transaction.date = paidAt`. That is correct for the ledger, but using it as the sole reporting date was incorrect. A single transaction also cannot represent several placement dates.
- `TransactionsService.update` applied direct-channel validation to linked multi-placement receipts, then could independently change amount, account, date, category, description and delete the receipt without changing its payment. The UI required an arbitrary channel.
- Web payment editors initialized payment time from a placement, rewrote it on schedule changes, and could silently derive cash amounts from changed prices. Payment currency and account currency could diverge; note-only updates could replace the historical rate and recreate allocation rows.
- Dashboard summary, comparison, sellers, channel performance and all-time calculations had incompatible date/attribution rules. Channel readers used payment dates or counted allocations without validating the full payment and live ledger receipt.
- Ad Sales delete-payment soft-deleted the receipt while deleting the payment relationship; restoring that receipt via generic Trash could resurrect an orphan. Deal deletion could race a new payment.
- Query invalidation did not consistently refresh the Finance ledger, dashboard and channel views after deal mutations.

## FINANCIAL MODEL

One live original `Transaction` per payment, plus a single expense reversal if explicitly voided. `Transaction.date` and `TelegramAdSalePayment.paidAt` are cash movement instants and must agree. Existing balances, account history, transfers, and historical member distributions retain the ledger basis.

Recognition is **computed, not persisted**: validate the entire active payment, receipt, allocation totals and ownership first. Each eligible allocation contributes one slice at `publishedAt ?? scheduledAt`. Canceled/missed unpublished placements are not recognized. Confirmed and scheduled revenue are exposed separately. Partial allocations remain recognized individually; residual cash is separately identified. No guess when overallocated or inconsistent. The original receipt, including voided receipt/reversal, remains the actual cash movement; neither voided receipt nor its reversal is counted again in recognition. There is no artificial splitting of money transactions.

Example: 600 paid December 1, three allocations of 200 on December 3, 5, 7 → account receives 600 on December 1; recognition totals 200 on each placement day. Rescheduling one allocation changes only its date; daily financial periods resolve in workspace timezone (including DST). Finance list explicitly displays both date bases; its ledger filter/sort still uses cash date.

Currency: the stored original amount, currency, account, paidAt, rate and primary value are not recalculated on a description-only edit. Allocation value is proportional to the receipt, not a second independent FX computation. Dashboard current-primary valuation uses its existing historical-rate source keyed by **cash date**, not placement dates; existing rate-source fallback remains if historical data is absent. Original primary currency code is not stored alongside legacy receipts; a workspace primary-currency change can require display revaluation. Commercial deal quote / outstanding metrics remain distinct from cash and allocation recognition. Linked all-time operating profit/payback excludes future placement dates beyond the current workspace calendar day; a selected future period can still expose scheduled recognition. Paid placement currency must match payment and deal settlement; to move accounts choose another account in the same currency. A funded placement cannot change currency or be priced below active allocations; reduce or correct allocations first. Hard deletion of a channel with allocation history is blocked (archive instead).

## DATABASE AUDIT (read-only Neon MCP, 2026-12-03)

Production branch of Nexeloq DB; catalog verified the existing Transaction, Payment, Allocation, Placement, Sale, Workspace columns. Local clean HEAD `86e73092`, deployed Railway successful main commit `f38dd75a2fe450185e1f57943eeb9bc1d2725cb8`; both have identical tree `4c013cdc498201d1e9376f21e090aae1c10a2429` before edits.

| Aggregate | Count |
|---|---:|
| Active linked payments | 67 |
| Null direct channel | 37 |
| Single recognition calendar date | 63 |
| Single-day cash/recognition date difference | 34 |
| Multiple recognition calendar dates | 3 |
| Underallocated (includes no allocations) | 10 |
| Overallocated | 2 |
| No allocations | 1 |
| Ineligible canceled/missed unpublished allocation | 1 |
| Linked deleted transactions / voided payments | 0 / 0 |
| Broken ownership/relationship links in inventory | 0 |
| Inconsistent cash account + date (same payment) | 1 |
| Payment currency differs from sale settlement / placement currency | 1 / 0 |
| Total conflicts under final stricter inventory | 2 |
| Amount, currency, primary value/rate mismatches | 0 |
| Unlinked transaction with advertising category, live / in Trash | 1 / 3 |
| Safe direct-channel metadata normalization | 2 |

Categories overlap and must not be totaled. Null direct-channel for a fully allocated multi-channel payment is legitimate (33 observed); a null direct channel is not itself corruption. The 34 date discrepancies are **not cash corrections**; read-time recognition addresses them without data repair. The account/date conflict, sale-settlement currency mismatch and two overallocated payments require source evidence; do not guess. Underallocation is valid. The three unlinked deleted ad-category transactions could be manual; category alone cannot establish former linkage.

## HISTORICAL DATA REPAIR

`scripts/db/ad-sales-repair.mjs` has a read-only dry-run default, scope by workspace, aggregate before/after, strict eligibility, SERIALIZABLE write, version checks and row locks, bounded timeouts, exclusive private backup (outside repo), and compare-and-set rollback. No currency, amount, payment, allocation, account or date writes. The two safe candidates have fully allocated, internally consistent receipts, all allocations on a **single distinct** channel, eligible placement statuses, and no direct link (5 and 6 placements). The single-channel metadata convention matches new payment writes. No arbitrary direct channel for mixed-channel or underallocated payments.

Use a separately provisioned local DB for tests. Production CLI requires deliberate protected environment injection of `AD_SALES_REPAIR_DATABASE_URL` (never in command arguments or logs). Do not load production into `DATABASE_URL` of API/test processes.

```sh
# Read-only; after reviewing target and scope
node scripts/db/ad-sales-repair.mjs
node scripts/db/ad-sales-repair.mjs --workspace "$WORKSPACE_ID"

# ONLY after explicit user approval, with private non-repository directory:
umask 077
node scripts/db/ad-sales-repair.mjs --workspace "$WORKSPACE_ID" \
  --execute --backup "$PRIVATE_REPAIR_DIR/ad-sales-before.json" \
  --confirm "REPAIR $WORKSPACE_ID"
node scripts/db/ad-sales-repair.mjs --workspace "$WORKSPACE_ID"

# Metadata rollback only; refuses changed records. Review before executing.
node scripts/db/ad-sales-repair.mjs --workspace "$WORKSPACE_ID" \
  --rollback --backup "$PRIVATE_REPAIR_DIR/ad-sales-before.json" \
  --confirm "ROLLBACK $WORKSPACE_ID"
```

The backup contains original/next channel and version identities, not financial amounts or credentials. Keep it at mode 0600; preserve securely until rollback window closes. Backup is written before DB commit; if a commit is uncertain, compare version/channel using read-only review before retry/rollback. An existing backup is never overwritten. Repeat apply against unchanged records produces zero changes (use a new backup path). No production apply was run. Candidate counts were evaluated with **the exact inventory SELECT** in Neon MCP, aggregated server-side.

Local repair integration test uses a unique disposable schema with synthetic records; covers dry-run immutability, scoped apply, account/FX/cash equality, idempotent replay, private backup, rollback, stale compare-and-set rejection, and exclusion for ambiguous/multi-channel/void/deleted/unallocated rows.

## RELEASE SEQUENCE (not executed)

1. Complete independent review and final verification below; resolve release-blocking lint or any new regressions. No schema migration is needed; validate deployed schema/catalog and normal Railway migration gate remains in place. No data mass rewrite.
2. Confirm private backup/PITR coverage, target workspace inventory and current deployed API/web versions; capture aggregates and current cash balance totals for comparison.
3. On the approved release checkout, with **separate explicit permission for production writes**:
   ```sh
   pnpm hooks:install
   pnpm ai:sync
   pnpm ai:sync --execute
   pnpm ai:sync:check
   pnpm release:check
   ```
   Do not bypass a failure, and do not direct local API at production.
4. Only after user approval, push approved commit to release branch and allow normal Railway `pnpm db:deploy:safe` pre-deploy workflow. Verify API and web deployed commit, health, and smoke read of linked sale/receipt and dashboard (no unauthorised publish).
5. Rerun exact read-only inventory against the deployed environment. Review and approve each workspace's repair counts. If desired apply metadata-only repair as above, then dry-run again; verify no remaining candidates, no money/rate/account/paidAt changes, and no unexpected rows. Ambiguous cases remain untouched for accounting review.
6. Smoke UI using an authorized test workspace/channel and unique fixture; no real Telegram publication required for cash/recognition verification. If publishing test explicitly authorized, follow `docs/telegram/PUBLICATION_RELIABILITY.md` and normal cleanup with exact IDs. Verify repeat request, cash vs recognition dates, payment edits, allocation dates/amounts, mobile, dashboard cache freshness, cancellation, reversal, deletion.
7. If a regression appears, stop repair, rollback metadata using version-checked backup (only if safe), then roll back API/web together to prior verified Railway deployment. Read-time recognition has no schema rollback. A deployment rollback restores the previous reporting behavior; it does not undo legitimate financial edits made meanwhile. Never restore a whole production snapshot to reverse metadata-only changes.

## RUNTIME COST

No added polling, timers, queues, services, notification jobs, logs or retention table. Zero extra idle DB wakeups or writes; no new external publication work. Payment mutations use bounded transactional reads and CAS/version checks; unchanged financial values avoid rewriting payment allocations. User-triggered read paths hydrate compact relation summaries. For 100 channels: existing manual-ledger read plus one batched linked-payment read; deduplicate selected payment IDs and validate all their allocations before filtering; complexity proportional to relevant placements/allocations, not a query per channel. Historical rate sources are batched by cash date. Dashboard all-time linked totals require a workspace-scoped historical linked-receipt scan (growth with payment history); no new persisted projections or retention cost. Recheck query plans and production response latency as historical volume grows. No live Neon sleep or Railway CPU/RAM/network benchmark was performed.


## IMPLEMENTATION / USER FLOW VERIFICATION

- Finance transaction list/read response contains shared `TransactionAdSalePayment` relation metadata, not a category-name guess. Desktop and mobile show sale deep link, all allocation dates/channels, cash date, unrecognized cash, and description. Generic linked removal and edits of money/date/account/category are rejected; the linked deal is the financial write workflow. Manual ad receipts retain direct-channel validation.
- Payment writes use compare-and-set versions and transaction isolation, validate account/deal/placement currency and current allocations, retain the historical rate when unchanged, and avoid rewriting allocations for note-only changes. Explicit delete removes the linked receipt atomically (no new orphan can be restored through Trash); void remains a cash reversal and cannot replay a second reversal. Deal cancellation/deletion guards concurrent additions. Checkout and Ads Bot reservation path share the existing backend checkout.
- The new sale form, register-payment form, and deal editor use actual payment date/time in workspace timezone; placement schedule and repricing do not silently rewrite them. Allocation changes are explicit. Same-currency account selection and lower-price guards are displayed. No standalone Finance/Groshly business logic changes.
- Dashboard and comparison, channel histories, channel/network economics, seller revenue and Ad Sales paid revenue analytics use the canonical split rather than double-counting receipt and allocation. Member-finance historical distribution keeps cash-date contract; voided/deleted receipt guards added.
- Ad Sales query keys invalidate Finance ledger/Dashboard/channel read models on placement and payment changes; actual balance caches refreshed for financial writes, not placement-only moves.

**Browser:** `scripts/qa/ad-sales/finance-e2e.cjs` passed on local NestJS + actual Next.js app and isolated PostgreSQL with synthetic account/channel fixtures. Browser authenticated API created a 600-unit payment (three 200 allocations, Dec 3/5/7 vs Dec 1 cash); Finance showed sale/channels/payment and placement dates. Desktop description edit wrote matching Payment.notes and Transaction.description; amounts, dates, and allocations unchanged. Dashboard each day recognized 200; cash-date recognized 0 and cash 600; whole period recognized 600/cash 600. API move Dec 5→6 and real deal-editor move Dec 6→8 shifted only one allocation and preserved paidAt, immediately reflected in Dashboard API. Single-placement synthetic publishedAt case with payment after publication recognized 100 on its placement day, same-key replay returned one payment; Finance edit passed. Mobile direct action/dialog and linked navigation passed (an initial menu-scroll race with two transactions was reproduced and removed).

**Not fully exercised:** creating the whole paid sale from the graphical checkout form. Actual receipt-date control and placement form were inspected, but isolated synthetic channels initially had no authorized publication source, and a further offline metadata fixture attempt encountered an invisible/click-intercepted channel mode button. Creation/checkout APIs and component/contract tests passed; the real browser test uses authenticated API creation rather than claiming the entire graphical checkout flow passed. No actual Telegram publication was attempted.

The browser harness requires local hosts on localhost:3000/4000 and explicit protected `AD_SALES_QA_DATABASE_URL` pointing to a disposable localhost database named `ad_sales_qa_*`; optional `QA_CHROMIUM_EXECUTABLE` for non-macOS Chrome. Run `node scripts/qa/ad-sales/finance-e2e.cjs`. Offline source-less fixtures deliberately cannot send Telegram messages. The isolated DB was created with schema via Prisma db push, not a production migration, and removed after QA; API/web hosts started for QA were stopped and ports verified. Existing shared Docker PostgreSQL was left running.

### Manual QA before release
1. Authorized test workspace: make a sale with independent payment time and later placement; check Finance and cash date separately.
2. Create three channel allocations with different dates; verify per-day and channel totals, unallocated cash, planned/published status, and amount/account/rate synchronization.
3. Edit description in Finance, verify note in sale. Move payment between same-currency accounts via deal, verify both balances. Move a placement, verify analytics refresh without reload.
4. Void a receipt; verify a single reversal, no recognized revenue, correct cash flow. Remove an eligible payment via deal, verify receipt cannot be restored separately. Confirm manual advertising transaction still requires channel.
5. Check alternate workspace/member permissions, invalid allocations, currency mismatch, price below allocation, date/DST transitions, and double submission.
6. Repeat dry-run/repair only after explicit approval; compare aggregate before/after; confirm all test data cleaned.

## REMAINING RISKS / RELEASE GATES

- Repository-wide lint gates are not green. Review changed-file warnings/errors and existing lint debt; do not bypass release checks. Production release cannot be declared ready merely from functional tests/builds.
- Currency mismatch between historical deal settlement and receipt has no approved FX settlement contract. New writes enforce one settlement/native currency; workspace reporting currency can differ. Historical inconsistent record stays visible as ambiguous cash, not recognized revenue.
- Legacy unlinked advertising-category trash records cannot be identified as former Ad Sales receipts from category alone; review original source evidence before restoring. New Ad Sales delete avoids orphaning.
- Finance list calendar filter/sort remains cash-ledger based (explicit labels); recognition dates shown separately. Dashboard is placement-period basis. A dedicated recognition-date filter can be introduced separately if required.
- Full GUI checkout and live production publication were not verified. No production data repair/migration/deployment/push was performed.
- All-time linked scan and historical conversion fallback remain points for production monitoring at scale. No new background workloads.

## CHANGED FILES

File inventory (tracked modifications plus new source/test files; graph output is ignored).

| File | Change |
|---|---|
| `apps/api/src/domains/finance/accounts/accounts.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/finance/accounts/accounts.service.ts` | Preserve linked historical payment currency. |
| `apps/api/src/domains/finance/member-finance/member-finance-read.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/finance/member-finance/member-finance-read.service.ts` | Exclude deleted/voided inconsistent receipts from entitlement inputs; keep cash ledger dates. |
| `apps/api/src/domains/finance/member-finance/member-finance.service.ts` | Exclude deleted/voided inconsistent receipts from entitlement inputs; keep cash ledger dates. |
| `apps/api/src/domains/finance/transactions/transaction-ad-sale-read-model.ts` | Relation-based read presentation and authorized linked transaction editing. |
| `apps/api/src/domains/finance/transactions/transactions-ad-sale-payment.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/finance/transactions/transactions.service.ts` | Relation-based read presentation and authorized linked transaction editing. |
| `apps/api/src/domains/operations/dashboard/dashboard-ad-sale-recognition.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/operations/dashboard/dashboard-ad-sale-recognition.ts` | Separate receipt movements and allocation-based recognition; workspace calendar boundaries. |
| `apps/api/src/domains/operations/dashboard/dashboard-channel-break-even.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/operations/dashboard/dashboard-channel-break-even.ts` | Separate actual cash flow and recognized advertising metrics / presentation. |
| `apps/api/src/domains/operations/dashboard/dashboard-channel-performance.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/operations/dashboard/dashboard-channel-performance.ts` | Channel recognition and compact performance model. |
| `apps/api/src/domains/operations/dashboard/dashboard-comparison.service.ts` | Recognize channel revenue by allocation dates, not cash date. |
| `apps/api/src/domains/operations/dashboard/dashboard-financial-metrics.ts` | Separate actual cash flow and recognized advertising metrics / presentation. |
| `apps/api/src/domains/operations/dashboard/dashboard-insights-read.postgres.integration.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/operations/dashboard/dashboard-insights-read.service.ts` | Seller attribution from canonical recognized allocation slices. |
| `apps/api/src/domains/operations/dashboard/dashboard-period.ts` | Period/calendar semantics, including local dates. |
| `apps/api/src/domains/operations/dashboard/dashboard-read.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/operations/dashboard/dashboard-read.service.ts` | Workspace permission-aware cash and recognition read model, including all-time valuation. |
| `apps/api/src/domains/operations/dashboard/dashboard-surface.ts` | Expose/filter recognition and cash fields according to view permissions. |
| `apps/api/src/domains/operations/dashboard/dashboard-transaction-valuation.ts` | Batch historical paid-date valuation; reuse known linked receipt value. |
| `apps/api/src/domains/operations/dashboard/dashboard-trend.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/operations/dashboard/dashboard-trend.ts` | Period/calendar semantics, including local dates. |
| `apps/api/src/domains/operations/dashboard/dashboard.controller.ts` | Expose/filter recognition and cash fields according to view permissions. |
| `apps/api/src/domains/operations/dashboard/dashboard.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/operations/dashboard/dashboard.service.ts` | Separate actual cash flow and recognized advertising metrics / presentation. |
| `apps/api/src/domains/telegram/telegram-ad-sales/domain/ad-sale-revenue-recognition.ts` | Canonical full-receipt allocation validation and recognition split. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sale-payment-deletion.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sale-payment-deletion.service.ts` | Atomic linked receipt deletion; avoid orphan Trash restoration. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sale-payment-write.ts` | Canonical payment write helpers, validations, CAS/concurrency. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-analytics-dataset-reader.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-analytics-dataset-reader.ts` | Batch valid allocation recognition and calendar period reporting. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-analytics-summary.ts` | Batch valid allocation recognition and calendar period reporting. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-analytics-utils.ts` | Batch valid allocation recognition and calendar period reporting. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-channel-analytics.ts` | Batch valid allocation recognition and calendar period reporting. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-checkout.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-checkout.service.ts` | Validate currency, account and allocation metadata at paid checkout. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-lifecycle-records.ts` | Prevent concurrent cancellation/deletion from orphaning receipts. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-payments.postgres.integration.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-payments.ts` | Canonical authoritative create, update, note, void paths. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-performance-analytics.ts` | Batch valid allocation recognition and calendar period reporting. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-placement-editing.ts` | Protect funded price/currency during rescheduling and editing. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-sale-records.ts` | Prevent concurrent cancellation/deletion from orphaning receipts. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-ad-sale-revenue.test-fixture.ts` | Synthetic complete linked-receipt fixtures used by channel tests. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-ad-sale-revenue.ts` | Read recognized channel allocations rather than payment dates; batch conversion. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-financial-read.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-financial-read.service.ts` | Read recognized channel allocations rather than payment dates; batch conversion. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-financial-summary-preparation.ts` | Read recognized channel allocations rather than payment dates; batch conversion. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-lifecycle.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-lifecycle.service.ts` | Protect funded allocation history against hard channel deletion. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-performance-history.service.spec.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/api/src/domains/telegram/telegram-channels/telegram-channel-performance-history.service.ts` | Read recognized channel allocations rather than payment dates; batch conversion. |
| `apps/web/src/components/features/finance/internal/finance-overview-editors.tsx` | Compact linked payment display and direct mobile Edit/View action. |
| `apps/web/src/components/features/finance/internal/finance-overview-list-rows.tsx` | Compact linked payment display and direct mobile Edit/View action. |
| `apps/web/src/components/features/finance/internal/internal-finance-overview.tsx` | Compact linked payment display and direct mobile Edit/View action. |
| `apps/web/src/components/features/finance/internal/linked-ad-sale-transaction.test.tsx` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/web/src/components/features/finance/internal/linked-ad-sale-transaction.tsx` | Compact linked payment display and direct mobile Edit/View action. |
| `apps/web/src/components/features/finance/internal/transaction-modal.test.tsx` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-modal-controller.ts` | Independent cash date/time, checkout/draft integration. |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-modal-draft.test.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-modal-draft.ts` | Independent cash date/time, checkout/draft integration. |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-modal-session.ts` | Independent cash date/time, checkout/draft integration. |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-modal-types.ts` | Independent cash date/time, checkout/draft integration. |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-modal.test.tsx` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-modal.tsx` | Independent cash date/time, checkout/draft integration. |
| `apps/web/src/components/features/growth/ad-sales/ad-sales-deal-overview.tsx` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `apps/web/src/components/features/growth/ad-sales/ad-sales-page.tsx` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `apps/web/src/components/features/growth/ad-sales/ad-sales-post-link-dialogs.tsx` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-detail-editors.tsx` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-details-dialog.tsx` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-details-modal.test.tsx` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-details-modal.tsx` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `apps/web/src/components/features/growth/ad-sales/crm/crm-ad-sale-launcher.tsx` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `apps/web/src/components/features/growth/ad-sales/crm/crm-contact-deals.tsx` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `apps/web/src/components/features/growth/ad-sales/deal-finance-transaction.tsx` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `apps/web/src/components/features/growth/ad-sales/payment-allocation-editor.tsx` | Explicit editable allocation accounting. |
| `apps/web/src/components/features/growth/ad-sales/payment-time.test.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/web/src/components/features/growth/ad-sales/payment-time.ts` | Independent payment instant; workspace timezone/DST validation. |
| `apps/web/src/components/features/growth/ad-sales/register-payment-form.tsx` | Independent payment instant; workspace timezone/DST validation. |
| `apps/web/src/components/features/operations/dashboard/dashboard-comparison.tsx` | Recognize channel revenue by allocation dates, not cash date. |
| `apps/web/src/components/features/operations/dashboard/dashboard-page.test.tsx` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/web/src/components/features/operations/dashboard/dashboard-page.tsx` | Separate actual cash flow and recognized advertising metrics / presentation. |
| `apps/web/src/components/features/telegram/publication-plan-calendar/publication-calendar-event-editor.tsx` | Targeted invalidation of ledger/recognition-dependent queries. |
| `apps/web/src/lib/api-types/finance/finance.ts` | Synchronized serializable Finance/Ad Sales/Dashboard read contracts. |
| `apps/web/src/lib/features/growth/telegram-ad-sales-query.test.ts` | Regression / integration fixture and assertions for the changed behavior. |
| `apps/web/src/lib/features/growth/telegram-ad-sales-query.ts` | Targeted invalidation of ledger/recognition-dependent queries. |
| `apps/web/src/lib/query-keys.ts` | Targeted invalidation of ledger/recognition-dependent queries. |
| `docs/qa/AD_SALES_FINANCIAL_INTEGRITY.md` | Independent review evidence and release runbook. |
| `packages/shared/src/index.ts` | Synchronized serializable Finance/Ad Sales/Dashboard read contracts. |
| `packages/shared/src/types/dashboard-insights.ts` | Separate actual cash flow and recognized advertising metrics / presentation. |
| `packages/shared/src/types/finance-ad-sale-payment.ts` | Synchronized serializable Finance/Ad Sales/Dashboard read contracts. |
| `packages/shared/src/types/telegram-ad-sales-analytics.ts` | Batch valid allocation recognition and calendar period reporting. |
| `scripts/db/ad-sales-repair.mjs` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |
| `scripts/db/ad-sales-repair.test.mjs` | Regression / integration fixture and assertions for the changed behavior. |
| `scripts/qa/ad-sales/finance-e2e.cjs` | Linked sale/placement/payment UX with independent cash fields and currency constraints. |

## TEST RESULTS

| Gate | Status | Evidence |
|---|---|---|
| Prisma validate / generate | PASSED | Existing schema valid; Prisma warns about preexisting SetNull relation with a required field. No schema/migration changes. |
| Shared typecheck/build | PASSED | Serializable read contracts built. |
| API full Jest, including Dashboard, publication and concurrent payment PostgreSQL integration | PASSED | 680 suites; 4,756 passed, 24 skipped (17 suites requiring other opt-in/integration settings); final run on dedicated local QA database for opted-in integrations. |
| Payment/deadline targeted regressions | PASSED | 296 tests / 29 suites (4 opt-in DB tests initially skipped; later publication/Ad Sales/Dashboard DB suites enabled in full run). |
| Real concurrent payment/void DB integration | PASSED | 1 regression, two Prisma clients; same-key creation yields one receipt, racing note/void admits one write, replay void no duplicate reversal. |
| Additional post-format and type-only focused regressions | PASSED | 32 tests / 5 suites; 18 tests / 2 suites after final test-assertion cleanup. |
| Historical correction test | PASSED | 2 tests, real local PostgreSQL isolated schema. |
| Web full Vitest | PASSED | 464 test files, 2,315 tests. |
| API / Web typecheck | PASSED | No TypeScript diagnostics. |
| API / Web production build | PASSED | Nest webpack compile; Next.js production compile/typecheck/static route generation. |
| Web changed-file ESLint | PASSED | Frontend targeted change passes with 0 errors/warnings. |
| Web full ESLint | FAILED | 50 errors, 112 warnings in repository-wide run; existing source lint debt. |
| API full ESLint | FAILED | Clean HEAD baseline worktree: 15,657 errors / 507 warnings. Candidate measured after formatting and typed historical read: 15,661 errors / 501 warnings (net +4 errors, -6 warnings); minor test assertion formatting/type cleanup followed. Not claiming an API lint-clean change or zero incremental lint debt. |
| i18n check | PASSED | 10 namespaces, 2,093 canonical keys (unused-key warnings). |
| Architecture | PASSED | Standard plus `ARCHITECTURE_STRICT=1`, 2,552 production TS/TSX files. |
| `pnpm check` | FAILED | Repository-wide lint gate; later stages of composite stopped. Relevant tests/types/builds were run separately. |
| `pnpm check:changed` | FAILED | Root scripts changed, triggers full `pnpm check`; same lint gate. |
| Browser regression (local, real API/UI) | PASSED | Single/multi receipt creation through browser API, desktop/mobile Finance linked modal, description save, Dashboard, actual placement editor move. GUI checkout submission alone not fully verified, see above. |
| Generic API E2E / standalone consumer Finance complete release suite | NOT RUN | No standalone behavior changed; focused real DB and browser regression run instead. |
| `graphify update .` | PASSED | AST incremental graph rebuilt, aggregated visualization; no LLM/API cost. SQL extractor dependency warning preexisting. |
| AI sync execute / release guard / push / deployment / production repair | NOT RUN | Separate explicit approval required; no production writes performed. |

## FINAL STATUS

**PARTIALLY COMPLETED — release candidate, not ready to push/deploy.** Core financial integrity, placement-date recognition, linked edit workflow, production read-only audit and tested metadata repair are implemented. Keep release blocked until lint delta and repository-level gates are resolved, full graphical checkout acceptance verified, and independent accounting review of ambiguous historical records completes or accepts the quarantine. Production remained unchanged.

# Independent release-readiness review — 2026-12-03

This section supersedes the first-pass release assessment above. The candidate remains uncommitted and has not been deployed. The independent review used the production-equivalent HEAD tree, Graphify navigation with source confirmation, a read-only Turing scope/contract review, local synthetic PostgreSQL fixtures, and read-only Neon inventory. No schema change, new product boundary, dependencies or release-guard changes are required.

## INDEPENDENT REVIEW FINDINGS

| Severity | Evidence / affected flow | Resolution |
|---|---|---|
| P0 | `updatePlacement` and sale-workflow update: remote reschedule preceded a later financial guard. A simultaneous payment could make that guard reject after the publication contract had already changed remotely. | Reject combined managed-post reschedule/reprice before any remote operation; separate independent financial mutation and scheduling operations. Existing publication recovery and claims remain independent. |
| P0 | Payment updates accepted a stale cached full draft; Finance note, Ad Sales allocation edit and void/delete could race. Same-currency account and sale pre-read was not authoritative after concurrent changes. | Version token/CAS, current in-transaction workspace/account/sale checks, serializable mutations, stale response conflict and explicit refresh. Preserve immutable historical FX except on explicit applicable financial change. |
| P0 | Idempotency could accept a reused key with different intent; parallel checkout could create conflict even for an identical retry; allocation remainder was rounded to cents although writes accept greater precision. | Compare replay intent for checkout/direct payment; exact decimal remainder; scoped uniqueness and conflict handling; no repeated financial writes on identical replay. |
| P0 | Ad Sales financial HTTP paths needed explicit workspace permission enforcement and account ownership validation. | Scoped guards on read/write routes and financial mutation inputs; no sale details or derived linked channel attribution exposed to Finance-only readers. |
| P1 | `telegram-ad-sales-analytics-dataset-reader` treated recognized slices as held allocations: canceled or quarantined deliveries could incorrectly become debt/overdue. | Keep contractual allocations separate from recognition. Clip outstanding at zero; canceled/missed unpublished placements are not collectible. Use canonical receipt recognition/current-primary historical valuation for paid KPIs. |
| P1 | Completed external sales with no placements lost revenue under allocation-only recognition. | Explicit external completed/no-placement cash-date recognition, no invented channel; unallocated normal sales remain unrecognized. |
| P1 | Dashboard comparison partial period mixed UTC clock with workspace-local recognition; seller counts and ledger date filter could disagree at the local midnight or DST transition. | Calendar-aware boundaries, including independent next-day midnight, and date-only filter translation. Current/default comparison labels use workspace calendar. |
| P1 | Channel summary/payback included future planned income inconsistently with Dashboard all-time. | Keep selected future-period forecast but exclude days after current workspace calendar date from all-time payback. |
| P1 | Stale cache registration draft/idempotency and missing member Finance/post-link summary invalidation could leave stale balances or overwrite edits. | Workspace-scoped draft, version-aware editor and stable retry key; reuse canonical invalidation keys and shared linked Finance refresh. |
| P2 | All-time linked-receipt hydration proportional to entire history; repeated conversion and misleading cash-flow label. | Keyset batches of 128, reuse period valuations, canonical historical conversion, label operational cash movements separately from recognized revenue. |
| P2 | Repair backup was created before commit but after uncommitted writes. | Exclusive private durable backup (fsync file and directory) before first update, then exact CAS version/channel update in SERIALIZABLE transaction; no financial field writes. |
| P3 | Baseline repository-wide lint debt and existing permitted file-size warnings. | No global cleanup, disabling rules, guard changes or raised architecture thresholds. |

### Scope and integrity

Turing reviewed each changed-file group against the initial production tree: transaction/account/member Finance, Ad Sales checkout/payment/sale lifecycle, domain recognition and analytics, Dashboard and channel/network metrics, shared API contracts, UI edit/link/cache surfaces, repair/test tooling and QA documentation. These are the same financial read/write graph, not an unrelated product refactor. Final delta is checked separately below; no staged changes were present. The legacy consumer Finance product remains separate. `prisma/schema.prisma` and `migrations` have no diff.

### Additional independent-review file inventory

All 98 initial paths listed above remain in scope; no original/user changes were removed. This table accounts for the 31 additional changed/new paths in the final 129-file candidate. Existing architecture boundaries and canonical providers were reused; no unrelated runtime/product/config change was added.

| File | Why needed |
|---|---|
| `apps/api/src/common/analytics/historical-amount-valuation.ts` | Reuse canonical historical paid-at valuation across reporting surfaces; no duplicated FX formula. |
| `apps/api/src/domains/finance/transactions/dto.ts` | Carry the expected edit version and explicit date-only filter contract. |
| `apps/api/src/domains/finance/transactions/transaction-date-filter.spec.ts` | Verify workspace date bounds and DST against actual ledger instants. |
| `apps/api/src/domains/finance/transactions/transaction-date-filter.ts` | Translate date-only filters to workspace instants without changing cash dates. |
| `apps/api/src/domains/operations/dashboard/dashboard-comparison-period.ts` | Convert calendar period markers to UTC timestamp ranges; preserve exact current DST endpoint. |
| `apps/api/src/domains/operations/dashboard/dashboard-comparison.spec.ts` | Non-UTC midnight, permission and maturity regression. |
| `apps/api/src/domains/operations/dashboard/dashboard-linked-revenue-read.spec.ts` | 129 receipts / 100 channels, batches and valued receipt reuse regression. |
| `apps/api/src/domains/operations/dashboard/dashboard-linked-revenue-read.ts` | Bound all-time relation hydration by keyset page; avoid per-channel queries. |
| `apps/api/src/domains/operations/dashboard/dashboard-postcard-evidence.spec.ts` | Local date labels and timestamp bounds regression. |
| `apps/api/src/domains/operations/dashboard/dashboard-postcard-evidence.ts` | Reuse comparison calendar boundary for existing postcard evidence only. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-analytics-inventory-alerts.ts` | Use contractual outstanding rather than recognized income for overdue alerts. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-bot-command.service.spec.ts` | Verify replay with generated payment date and changed intent. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-bot-reservation.service.ts` | Same checkout idempotency contract, including generated timestamp retry. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-checkout-replay.ts` | Match payment and sale intent against existing key; one replay path. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-edit-workflow.service.spec.ts` | Reject mixed financial/managed reschedule before remote operation. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-edit-workflow.service.ts` | Separate schedule and financial mutation guards; protect publication deadline. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-http-authorization.service.spec.ts` | Scope/permission regressions, including payment rights and foreign sale. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-http-authorization.service.ts` | Canonical workspace authorization and bounded sale identity lookup. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-payments.controller.spec.ts` | HTTP permission/expected version regression. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-payments.controller.ts` | Enforce scoped finance/sales permissions on every payment mutation. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-placement.controller.ts` | Enforce scoped placement permissions and route contract. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-sale-projections.ts` | Typed payment projection and exact decimal serialization for linked data. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-transaction.dto.ts` | Expected update version and exact payment input validation. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.controller.ts` | Scope create/read/edit and financial workflows through canonical authorization. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.module.ts` | Register the scoped authorization provider in existing domain composition. |
| `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.service.ts` | Use shared FX helper in analytics dataset, wired in existing domain composition. |
| `apps/web/src/components/features/growth/ad-sales/ad-sale-network-pricing.tsx` | Accessible Sale total input label used by the genuine checkout regression. |
| `apps/web/src/lib/features/finance/finance-api.ts` | Send expected version for linked note edit. |
| `apps/web/src/lib/features/growth/telegram-ad-sales-api.ts` | Send payment CAS/version and retry contract over existing client. |
| `packages/shared/src/types/telegram-ad-sales.ts` | Shared payment version and synchronized read/write contract. |
| `scripts/qa/ad-sales/README.md` | Reproducible isolated browser fixture setup and safe local credential injection. |

## FIXES APPLIED / FINANCIAL RECONCILIATION

`Transaction.date` and `TelegramAdSalePayment.paidAt` remain the ledger instant; the allocation recognition date is `publishedAt` when available, otherwise eligible `scheduledAt`. Native held allocations are not a second cash receipt. The same valuation is attached to each allocation proportionally at the original paid-at rate, without mutating persisted amounts/rates, including changes in the current workspace primary currency. Manual revenue retains its ledger date and explicit channel. Reversals preserve cash movement but voided original/offset do not become recognized earnings. Soft-deleted receipts are excluded; money/account edits for linked receipts are through the sale editor, not generic transaction mutation or orphan restoration. Finance displays cash-date list/filter/group/sort semantics explicitly, all distinct placement dates, sale links, and amount per allocation; it does not manufacture one recognition date for a multi-date payment. Dashboard period values distinguish confirmed, scheduled, unapplied and quarantined cash. An operational cash total is not an account balance or a marketing recognition total.

Representative synthetic equivalent to production categories (primary currency units; each native 600 receipt is valued at 1,200 at the saved rate):

| Case | Old receipt-date reporting | New allocation recognition | Cash movement |
|---|---|---|---|
| 3 equal allocations on Dec 3/5/7, cash Dec 1 | 1,200 on Dec 1 | 400 each on Dec 3/5/7; 0 on Dec 1 | 1,200 Dec 1 |
| 100 native eligible + 200 canceled unpublished, 300 unassigned | 1,200 on cash date | 200 eligible + 1,000 unapplied | 1,200 |
| No allocations, ordinary purchase | 1,200 on cash date | 0; 1,200 unapplied | 1,200 |
| Overallocated or mismatched ownership/currency/ledger relationship | 1,200 on cash date | 0; 1,200 quarantined pending evidence | 1,200 |
| Completed external deal, no placements | 1,200 on cash date | 1,200 confirmed; no channel attribution | 1,200 |
| Actual publication before receipt | cash-date income | recognize at actual publication date, even when cash arrives later | unchanged paidAt |
| Reschedule one unpublished allocation | receipt-date unchanged | only that allocation moves | account/rate/cash/date unchanged |
| Void and reversal | original and reversal cash | no active recognized receipt | original and opposite cash movements |

These are regression fixtures, **not amounts from production**. Tests also cover fractional allocations, immutable history, cross-workspace references, DST/local midnight, canceled/missed allocation debt, future forecast cutoff, and permission-aware channel detail. For real production data, no classifications are added together: repeat Neon inventory confirmed 67 active, 37 null direct channel, 63 single date (34 differing cash/recognition day), 3 multi-date, 10 underallocated, 2 overallocated, 1 without allocations, 1 ineligible placement, 2 payment/sale/ledger conflicts, 0 broken ownership links/linked deleted transactions, and 2 metadata-only candidates. Aggregate recognition eligibility: 62 receipts with recognized allocation(s), 10 with unrecognized balance, 4 quarantined, 1 entirely unrecognized ordinary receipt; classes overlap as applicable. No completed external paid receipts were observed. Null direct channel alone is not corruption. The two ambiguous currency/ledger conflicts and overallocations require source records, not speculation. No production amount or personal data was copied to this report.

The repair is optional and **not a functional release prerequisite**. Read-time recognition is authoritative regardless of direct-channel metadata; do not change 34 cash dates. The two metadata candidates can be normalized separately only after express approval. Local repair tests verified dry-run, private/exclusive backup, repeated apply, immutable money/rates/account/date, rollback, stale-version conflict, and pre-existing backup failure without writes.

## PERFORMANCE

No new periodic work, polling, idle writes, external requests, scheduling lane dependencies, persistent projections or retention tables. Dashboard all-time history uses keyset pages of 128 scoped linked receipts; one relation hydration per batch (not per channel), shares matching valuations with selected-period reads, and only retains valuation entries for requested receipt IDs. A focused 129-receipt/100-channel regression checks aggregation across pages. Workspace timezone is obtained with a compact lookup only when a Dashboard range is omitted/partial; no extra call when dates are explicit. Selected-period collection still scales with selected rows; all-time work still scales with receipt history and historical rate instants, not O(1). Existing history rate source batching avoids per-allocation external calls; very long histories remain a monitoring item, not a new idle load. Cache invalidations are mutation-triggered and use shared keys; no new frontend polling.

Neon catalog read-only verification: payment `(workspaceId,status,paidAt)`, unique transaction/reversal and workspace/idempotency keys; allocation payment/placement lookup; placement workspace/status/scheduled and workspace/published; transaction workspace/deletedAt and workspace/type/category; rate base/target/date DESC indexes exist. Safe EXPLAIN (no ANALYZE/write) of representative paginated linked receipt query on the largest active-payment workspace: planner estimates ~91 transaction / 45 payment rows, hash join ~21 rows, sort/limit cost 20.08. Small tables reasonably use sequential scans. This is a planner estimate, **not** a measured production latency/CPU/RAM/network or Neon sleep benchmark. 100 channels do not introduce a channel-by-channel DB loop. No Railway/Neon provisioning or resource changes. Verify response p95 and compute baseline after deployment, particularly long all-time periods; no speculative indexes added.

## BROWSER E2E

**All four requested scenarios PASSED** after first-pass gap was addressed, and PASSED again on a fresh disposable database with the final built API/web source after the final Turing and uncertain-stream corrections. The harness uses real Next/Nest hosts, local PostgreSQL, synthetic user/workspace/channel/account fixtures, actual Playwright Chromium navigation, and authoritative read-only DB/API assertions. All sale/payment/placement create/edit/reschedule/cancel steps are through the website UI; API/Prisma only provision initial fixtures and assert outcomes. No real Telegram account, publication, invitation, bot token or remote artifact. A stale checkout hydration race initially disrupted multi-channel selection; the regression now opens the loaded sales view's real Sell ad button, checks the selected ledger account and channels, and scopes form drafts to the website selected workspace.

| Scenario | Outcome / evidence |
|---|---|
| A | **PASSED:** true one-channel checkout amount 100, distinct actual paid/placement dates; Finance shows linked deal and allocation date, description updated through linked transaction modal, Dashboard recognizes 100 on placement date, not paid date. |
| B | **PASSED:** true multi-channel/multi-date checkout, four 100 allocations funded by one 400 receipt. Period, channel and all-time totals checked; linked Finance→sale payment edited 400→350; receipt/allocations/recognized amounts and cash synchronize. |
| C | **PASSED:** true 150 checkout followed by 60 partial payment; UI moves the placement; original payment date and rate stay exact; recognition moves to the new date; cancellation removes recognition and retains actual cash. |
| D | **PASSED:** mobile viewport Finance transaction→linked deal, edit 350→340 and switch to QA Reserve account, save, navigate back, verify no horizontal overflow and reload. Final 3 live cash receipts total 500 (100+340+60); no duplicate transaction. |

Reproduce with `scripts/qa/ad-sales/finance-e2e.cjs` and the QA README. Use a fresh disposable `ad_sales_qa_*` localhost database, Prisma schema push, protected `AD_SALES_QA_DATABASE_URL` injected into the process; run isolated API on localhost:4000 and Next on localhost:3000 with synthetic JWT/encryption values and Telegram transports disabled. Run `node scripts/qa/ad-sales/finance-e2e.cjs` from repo root. Hosts stopped after the run; both ports verified closed. Never run this harness on production. No Finance CSV export flow was found in the internal Finance surface; no new export was invented. For the release smoke, follow the manual QA above and repeat the A–D checklist with authorized local/test records only.

### Final Turing integration follow-up

The final read-only Turing pass found two more P1 inconsistencies and independently verified their fixes. `DashboardComparisonService` now separates workspace calendar markers (native daily observations and labels) from real UTC timestamp ranges (financial receipts, sales, post reach, postcard evidence); the current endpoint preserves the exact instant even in the repeated DST hour. Regression checks use Warsaw midnight and the repeated autumn hour. `summarizeRecognizedReceipts` now includes baseline-visible direct-channel attribution for Finance+Channels readers without Sales, matching the selected-period model while still redacting derived non-direct allocations and linked details. No remaining confirmed blocker in the final review. A separate frontend transport review also confirmed that checkout can commit a receipt before the final event is delivered; uncertain stream failures now revalidate the existing sales and derived Finance/member/account/Dashboard/channel/calendar caches as appropriate while keeping the same idempotency key. The unpaid stream failure does not refresh cash surfaces. Two focused query regressions passed.

## LINT DELTA

Production-equivalent clean baseline (`HEAD` and deployed SHA have identical trees) and candidate were linted with the same installed toolchain. API baseline was captured from a separate clean checkout; Web baseline was independently recreated from `git archive HEAD` (no business data/environment). The baseline was **15,657 API errors / 507 warnings**, not a target for global remediation.

| Surface | Baseline errors / warnings | Final errors / warnings | Net error / warning delta | New diagnostics |
|---|---:|---:|---:|---:|
| API full ESLint | 15,657 / 507 | 15,282 / 483 | −375 / −24 | **0** |
| Web full ESLint | 50 / 112 | 50 / 112 | 0 / 0 | **0** |
| New API source/test files | — | 0 attributable diagnostics | — | **0** |
| Changed Web files | — | 0 errors / warnings | — | **0** |

The initial candidate's net +4 API errors masked new test/projection errors. The independent comparison enumerated the 81 changed API TS files in ESLint JSON, mapped unchanged lines to the baseline using source diff blocks (including moved identical source lines), matched severity/rule/message and source region, then corrected all unmatched diagnostics. The final merged snapshot (full changed-file analysis plus exact lint of the last Turing files) has **zero unmatched errors or warnings**. On unchanged API files the full baseline/candidate diagnostic comparison found only one old warning rendered with a reordered type-property description at the identical `bot-billing.service.ts:93:7` rule/location; it is not an added warning. Web baseline and final report match all 162 diagnostic locations/severities; none is in the changed files, and explicit lint of changed Web files (including final stream changes) is clean. No rule disabled, test assertion weakened, config changed, or architecture ceiling raised.

`pnpm check:changed` is the strict development check and still exits nonzero on repository-wide legacy lint. `scripts/quality/check-changed.mjs --release` catches only API and Web full lint failures and reports them without suppressing other commands/errors; this matches `.github/workflows/ci.yml` legacy debt report steps. The actual `pnpm release:check` completed with exit 0, including non-lint checks. The guards, workflows, package scripts and production deployment scripts remain unmodified. The full final API lint was rerun after the last fixes for the exact numbers above; it still exits 1 because of baseline debt, not new failures.

## TEST RESULTS

Final successful runs on the isolated candidate, with relevant PostgreSQL integration URLs injected into the process only after a localhost/port/database guard:

| Verification | Result | Evidence |
|---|---|---|
| API full Jest (`pnpm test:api`) | **PASSED** | 683 suites, **4,780 tests passed**, 17 suites / 24 tests skipped (other opt-in providers / DB settings). This final rerun includes the last Turing fixes and dashboard/publication/payment opt-in DB tests. |
| Payment/write-path focused + real concurrent PostgreSQL | **PASSED** | 12 suites / 166 tests; two competing clients, identical/reused-key intent, stale versions, edit/delete, void/allocation amount update, amount versus schedule; no orphan/duplicate cash. |
| Publication deadline and recovery regression gate | **PASSED** | 21 suites / 178 tests (`task-runner`, scheduled tasks/scheduler, due batches, managed publication/reconciliation/rescheduler, VP lifecycle, publication journal/deadline, MTProto publish, Bot API rejection). No real Telegram publication. |
| Final Dashboard/recognition/analytics targeted DB suite | **PASSED** | 9 suites / 40 tests in focused run, final added postcard regression included in full 4,780 count. |
| Historical repair, `node --test scripts/db/ad-sales-repair.test.mjs` | **PASSED** | 2/2 including real disposable PostgreSQL schema; no production apply/rollback. |
| Web full Vitest | **PASSED** | 464 files / **2,321 tests**, including final uncertain checkout stream regressions. |
| Browser E2E A/B/C/D | **PASSED** | All four genuine checkout/edit UI scenarios, repeated on a fresh disposable database against the final candidate after all fixes; runner exit 0, local DB only. |
| Shared lint, typecheck, build; Prisma generation | **PASSED** | Existing release check executed all commands; no Prisma schema/migration changes. |
| API typecheck and build | **PASSED** | Repeated after final Turing fixes. |
| Web typecheck and build | **PASSED** | Production Next build in the release check, including stream-cache fix. |
| Standalone Finance regression (untouched product) | **PASSED** | API 12 suites / 53 tests; web 83 files / 449 tests; Prisma generation, both typechecks/builds passed as part of the existing release check. Generated tracked build artifacts restored to their original content because unrelated to this change. |
| Architecture (normal + `ARCHITECTURE_STRICT=1`) | **PASSED** | 19 architecture policy tests; 2,557 production TS/TSX files scanned; no threshold/baseline relaxation. |
| i18n | **PASSED** | 10 namespaces, 1 fragment, 2,093 canonical keys; existing unused-key warning, no new missing translations. |
| `pnpm check:changed` | **FAILED — legacy lint only** | Root script changes select full `pnpm check`; strict recursive lint fails on pre-existing Web/API debt. Separate typechecks, tests, builds and actual release gate above cover downstream steps. |
| `pnpm release:check` (safe check mode) | **PASSED** | Exit 0, read-only `ai:sync:check` (considered=0, failed=0); release path continues on legacy API/Web lint reports and completes all shared/API/web/standalone typechecks/tests/builds. This run was followed by the final Turing Dashboard fixes, which received a full API rerun, exact lint delta, API build/typecheck, strict architecture, and independent re-review. Mandatory release gate must run again after authorization on the exact release checkout. |
| `pnpm ai:sync` dry-run | **PASSED** | 0 considered / 0 failed, pending before/after 0, production amounts unchanged; no sync execute. |
| `graphify update .` | **PASSED** | AST-only incremental update; 25,686 nodes / 81,985 edges / 922 communities; existing optional SQL extractor warning (no graph runtime service). |
| Diff / scope / local cleanup | **PASSED** | `git diff --check` clean; 129 changed/new paths (81 API, 38 web, 5 shared, 2 db tooling, 2 QA tooling, 1 QA report). Zero staged changes; no schema/migration/lockfile/release-guard diff. Both original and final replay QA hosts stopped, local ports 3000/4000 HTTP 000; each disposable QA database had zero active connections and was removed, catalog verified absent. Existing local PostgreSQL container left running. |
| Production deployment / repair / AI execute / push | **NOT RUN (intentionally)** | User approval required; no production writes or external messages. |
| Live Railway CPU/RAM/network and Neon sleep latency measurement | **NOT RUN** | Read-only catalog/EXPLAIN and synthetic scaling test only; monitor after release. |

## RELEASE BLOCKERS

None confirmed in the reviewed candidate after final Turing follow-up and re-verification. Repository baseline lint is not a production-release blocker under the existing unmodified `--release`/CI policy; new diagnostics were independently compared rather than hiding them in a net total. The optional two-row metadata repair and historical ambiguous payment accounting review are not required for functional release. Release approval is still required; no claim that the changes are live. The 24 skipped tests belong to other opt-in paths; the payment, dashboard, publication, repair and browser tests relevant to this task ran with their isolated PostgreSQL configuration.

## RELEASE RUNBOOK

After the user's separate authorization to release, and on the exact approved commit:

1. Review diff and report; verify previously deployed API/web commit and PITR/backup coverage. Repeat read-only inventory for the target Nexeloq workspace and capture aggregate balances/recognition. No new schema migration is needed; keep normal safe DB deployment guard.
2. Install tracked hook `pnpm hooks:install`. Run `pnpm ai:sync` (dry-run), examine pending/failed and totals, then **only with explicit write approval** `pnpm ai:sync --execute`, `pnpm ai:sync:check`, `pnpm release:check`. If any mandatory gate fails, stop; never bypass the guard, execute against an ambiguous target, or start a local API host against production.
3. After explicit push/deployment authorization, push the approved commit through normal CI/Railway deployment; do not change hooks or legacy lint policy. Verify deployed API and web SHA match, health/ready signals and startup logs, existing migration guard and environment target. Do not claim release until actual deployed version is confirmed.
4. Smoke through an authorized test workspace/channel using a unique fixture marker and record IDs. Validate Finance cash date vs placement revenue, A–D checkout/edit paths, concurrent/duplicate retry behavior, permission-limited reads, Dashboard period/category/channel sums and account balances. Confirm publication lane unaffected; no real message/send is necessary for financial smoke. If a production Telegram publication test is separately authorized, track and clean all remote and local fixture IDs via normal application flows, verify removal, retain failed IDs for retry. Monitor DB/query latency and Railway/Neon baseline.
5. Repeat production read-only inventory. If separately authorized and after verifying backup scope, optionally run repair for the two safe metadata candidates: dry-run → scoped apply with explicit confirmation and new private 0600 durable backup → dry-run and compare financial invariants. Do not guess/correct historical ambiguities or rewrite cash dates. Repair is independent of deploy and may be deferred entirely.
6. On regression, stop rollout/repair; rollback API+web together to the previous verified Railway deploy, then smoke health/read models and payment workflows. If metadata repair ran, compare exact versions and channel IDs and use private backup CAS rollback only for unchanged records; inspect uncertainty before retry. Do not overwrite newer user edits or restore a whole database snapshot for metadata repair. Preserve normal publication claims, recovery and established target instant/channel contract. Reconcile legitimate financial writes since release with ledger evidence; application rollback does not undo them.

## FINAL STATUS

**READY FOR RELEASE APPROVAL** — candidate locally verified; no release or production mutation executed. Final authorization gates remain exactly as specified above.

# Production release execution — 2026-12-04 (Europe/Warsaw)

User authorized the normal release gates, AI synchronization, commit, push and automatic deployment of this exact candidate. Historical repair, manual financial mutations, production test transactions/messages, and infrastructure changes were **not** authorized or executed. This post-release audit (including private business aggregates) is kept in the local QA report, not pushed as a second deployment.

## RELEASE

- Target: `Matvey1347/Telegram-App`, `main`; Railway project ALL API, production; Vercel Nexeloq production; Neon Nexeloq DB project `green-math-00334355`, branch `br-blue-queen-ah774yhu` (primary, ready). AI sync production URL host matched this exact Neon endpoint; local `DATABASE_URL` was verified loopback and separate.
- Before: production commit `f38dd75a2fe450185e1f57943eeb9bc1d2725cb8`, tree `4c013cdc498201d1e9376f21e090aae1c10a2429`. Original local branch HEAD `86e7309265916cb6180c0f823d3f6eafc9a1607d` had identical tree but extra local ancestry. A separate local release branch based directly on `origin/main` preserved those commits and carried only the 129 reviewed paths. Full path and SHA256 manifest comparison: 129/129 matched, no unexpected/missing paths, no source changes while release gate ran; generated standalone build artifacts restored only to their original content. Commit blob hashes matched the tested candidate.
- Release commit: `9b0a300773305a430d5507bc51a64a538d8617fa`, tree `ba6bf62cec2c256b87ea634839c88663d1dbdff3`, parent exactly `f38dd75a2fe450185e1f57943eeb9bc1d2725cb8`. `git push origin HEAD:main` was a normal fast-forward; remote main independently confirmed. No force push, hooks bypass, code or guard changes during release.
- Push triggered the normal automatic Git deployments at 05:24 UTC (06:24 Warsaw). New Nexeloq API succeeded at 05:28:29 UTC; Finance API at 05:27:51 UTC. Both Vercel targets READY and their production aliases were verified on the new SHA. Finance API and Web were triggered automatically by the existing shared-package/monorepo watch policy; no manual standalone deployment was initiated. The new Web became READY before the API; shared read fields are additive/optional, version checks are optional for old clients, and new guarded writes fail closed on invalid inputs. No mutation smoke occurred during the version-skew interval.
- Rollback targets before release were confirmed as available by Railway `canRollback` and Vercel `isRollbackCandidate`. No rollback was executed. Use coordinated deployment rollback if a release-caused, critical runtime/data or delivery regression is confirmed, not a database restore.

| Service | Prior deploy (rollback) | Release deploy | Result |
|---|---|---|---|
| Railway Nexeloq API | `8af0b1e5-3b46-474c-9c6e-c0c8c928b0c7` | `934079e9-7124-46e9-b470-1ccc8f230240` | SUCCESS, active, 1/1 replica |
| Vercel Nexeloq Web | `dpl_FwceXadZj15QeKQ18ZhW5qD95wT7` | `dpl_5A9hc8DCG4NzJyHaCJNfNSa8DVmJ` | READY, `www.nexeloq.com` and apex alias verified |
| Railway Finance API (automatic) | `89d961ae-568d-4e14-bddb-2213c4b84aac` | `c6c5851c-61f7-42d1-9816-05541f08256f` | SUCCESS, active, 1/1 replica |
| Vercel Finance Web (automatic) | `dpl_3DNTxXY1XirH5SfAxTSjvvjXkXku` | `dpl_6CHtJHi4W4tZuoaSNMCHcjECEF1j` | READY, `groshly.nexeloq.com` alias verified |

## RELEASE GATES

| Gate | Actual result |
|---|---|
| `pnpm hooks:install` | PASSED; `.githooks` installed |
| `pnpm ai:sync` | PASSED; dry-run, considered=0, pending=0, failed=0; production totals unchanged |
| `pnpm ai:sync --execute` | PASSED; no receipts inserted or acknowledged, considered=0, failed=0, pending=0, no production monetary change |
| `pnpm ai:sync:check` | PASSED; pending=0; repeated within the gate and pre-push hook |
| `pnpm release:check` | PASSED, exit 0, rerun on the **final** exact source before commit; no exceptions beyond existing report-only legacy lint policy |
| API full Jest within release gate | PASSED, 678 suites / 4,759 tests; 22 suites / 45 tests skipped by the ordinary gate without optional isolated DB env. Earlier exact-candidate opt-in isolated PostgreSQL run: 683 suites / 4,780 passed (24 skipped), genuine browser A–D all passed. |
| Web full Vitest within release gate | PASSED, 464 files / 2,321 tests |
| Standalone Finance | PASSED, API 12 suites / 53 tests; Web 83 files / 449 tests; both builds/typechecks |
| API/Web/Shared typecheck/build; Prisma generation | PASSED |
| Architecture normal + strict | PASSED, 2,557 files, 19 policy tests |
| i18n | PASSED, 10 namespaces / 2,093 canonical keys |
| Lint baseline/delta | PASSED (no new attributable errors). API 15,657→15,282 errors, 507→483 warnings. Same final full diagnostics; sole message text change on unchanged bot-billing warning is property order. Mapped changed API file diagnostics: zero unmatched; Web complete 50 errors / 112 warnings exactly matches baseline locations, none on changed files. Global lint returns nonzero by design; unchanged release gate reports it and exits 0. |
| `graphify update .` | PASSED, incremental AST, 25,687 nodes / 81,986 edges / 934 communities |
| `git diff --check`, staged whitespace, reviewed manifest, exact commit | PASSED; 129 intended paths only; staged/unstaged otherwise clean before push, protected schema/guard/lockfile/workflow diff zero |
| Push-time guard | PASSED, actual push `--check` considered=0 / failed=0 / pending=0 |
| GitHub CI run 273 (`47273637800`), first attempt | FAILED: api-checks, shared-checks, prisma-baseline and strict architecture step passed. `architecture-checks` tooling tests failed to load generated Prisma client; `finance-checks` unchanged Groshly test failed on `Promise.withResolvers` under CI Node; **both exact failures confirmed in pre-release CI run 272 (`46979588524`)**. Unchanged `tab-identity-provider.test.tsx` favicon timing assertion failed in web-checks (463 files passed, 1 failed); local full suite passed. Retried only web-checks on exact same commit (job `145360453295`): **PASSED**, including full Vitest, production build and Railway build check. CI overall remains FAILED exclusively on the two confirmed pre-existing baseline jobs, not a new release failure. No new deployment or guard bypass. |

## FINANCIAL RECONCILIATION

Neon MCP SELECT-only audit at preflight (05:19 UTC), immediately before push and after deployment (05:28–05:29 UTC); repeated at 20:59 UTC after a tooling/observation gap. Three snapshots have identical aggregate rows and cryptographic comparison fingerprints across receipt/payment amount, account, currency, paidAt, transaction date, historical rate, valuation and allocation amount/placement schedule/publication status. Balances and account checksum exact matches, not merely rounded values. No additional material contradiction versus the independent review; 67 active / 67 distinct linked transactions, 0 missing or deleted linked receipts, 37 null direct channel, 63 one date (34 different from cash), 3 multidate, 10 underallocated (includes sub-cent decimal residues), 2 overallocated, 1 no allocation, 1 ineligible canceled/missed unpublished placement allocation, 2 cash/settlement conflicts, 4 total ambiguous, 2 optional metadata candidates. These counts overlap.

Amounts below are **native-currency ledger and allocation totals** from the actual active linked population, displayed rounded to two decimals; they are not mixed-currency totals or a claim of the exact converted Dashboard value. Old linked-ad receipt model treated cash as revenue on transaction date; new model budgets that same receipt between confirmed published allocations, scheduled eligible allocations, unallocated/ineligible cash and ambiguous excluded cash. No completed external cash-only sale in this population. `amountInPrimaryCurrency` can reflect historical primary currency; the read model converts at the historical paidAt valuation for the current workspace primary currency when required. This audit does not rewrite rates.

| Currency | Active receipts | Cash before = after / old receipt-based ad income | New confirmed | New scheduled | Unallocated/ineligible cash | Ambiguous excluded cash | Reconciled total |
|---|---:|---:|---:|---:|---:|---:|---:|
| UAH | 62 | 27,732.50 | 14,560.80 | 9,015.00 | 780.70 | 3,376.00 | 27,732.50 |
| PLN | 1 | 150.00 | 0.00 | 150.00 | 0.00 | 0.00 | 150.00 |
| USD | 4 | 41.20 | 41.20 | 0.00 | 0.00 | 0.00 | 41.20 |

Four ambiguous UAH receipts consist of two overallocated receipts, one conflicting receipt account/date, and one sale/payment settlement-currency mismatch; 0 receipt/account currency mismatch, 0 historical exchange-rate mismatch. No guessing. Cash remains in the ledger. Candidate Dashboard renders confirmed, scheduled, unallocated and ambiguous cash separately under the advertising revenue card (source and exact local test verified); authenticated live display was not available in this release smoke. The new model does not discard cash or manufacture channel attribution. The two metadata candidates remain untouched and are not required to release.

All 10 non-deleted accounts in the linked workspace retained exact balances and transaction counts: PLN 2 accounts / 40 tx / 273.34; UAH 6 / 121 / 18,629.00; USD 2 / 8 / 20.45. Account-level balance checksums and native currency aggregate totals are identical at preflight, immediate followup and late followup. The SQL uses the same account ledger equation (`initialBalance + income − expense − outgoing transfer + incoming transfer`) and excludes deleted transactions/transfers.

## PRODUCTION SMOKE TESTS

| Check | Result / actual evidence |
|---|---|
| Public Nexeloq API health | PASSED, HTTP 200 `status=ok` before, after, and late follow-up. `/api/health/ready` is not a Nexeloq endpoint (404 baseline); do not conflate it with Finance readiness. |
| Production Nexeloq Web | PASSED signed-out smoke: verified alias to new deployment, login page HTTP 200. Chrome had no authenticated session and user was asked to sign in manually; no credentials were collected. No authenticated session was observed. |
| Finance sibling health | PASSED `api.groshly.nexeloq.com/api/health/ready` HTTP 200, `ready` / `database=connected`; Groshly public Web HTTP 200. |
| Access guard | PASSED signed-out GET `/api/telegram-ad-sales`, `/api/transactions`, `/api/dashboard/summary` each HTTP 401; no anonymous business data disclosed. This is not an authenticated isolation or functional endpoint test. |
| Existing sales / linked transactions / multi-date placements / paidAt, account, FX | PASSED data-layer read-only reconciliation and unchanged checksums, not an authenticated screen check. |
| Authenticated Ad Sales / Finance list and edit-modal rendering, channel selector, Dashboard/network/period results on existing data | NOT RUN in production: signed-out browser, no usable authorized session. Exact candidate's local browser A–D and DB regressions passed before release. No test payment, mutation, message or production entity created. |
| Scheduler / publication lane | Initial post-release run resumed: 6 successful reconciliation runs, 0 failed in 05:28–05:31 UTC; later DB history shows 7 local posts dispatched / 0 failures at 08:10 UTC, two VP maintenance runs processed 3 direct-promotion deletions / 0 failures. 20 posts marked published and verified with remote message IDs since release. No post-release scheduled Ad Sales placements due (0) and no late SCHEDULED LOCAL rows. No real Telegram smoke action was made. |
| Native schedule reconciliation | WARNING, late check: 225 pre-existing overdue schedule rows (224 MISSING, 1 SCHEDULED) initially unchanged; at 20:56 UTC, 241 total, of which 16 additional native/legacy-mode rows are still locally SCHEDULED/UNVERIFIED. All 16 were created before release, 0 linked to ads or VP, 13 TELEGRAM_NATIVE and 3 NULL mode with native scheduled IDs. 14 have exactly one nearby observed TelegramPost and 2 have none; none matched by normalized text, and only 1 direct native message ID match. Nearby timing alone is not identity proof. The last reconcile_due run succeeded at 10:18 UTC, then `nextScheduledRunAt` became null while 15 of those pre-existing posts were due later; no further reconciler runs observed. This is a real local reconciliation warning, not proof of late/missing Telegram delivery. The scheduler, due predicates and managed-post publication/reconciliation path are byte-identical to the prior production commit; local dispatch succeeded after deployment. No confirmed critical release-caused publication failure or safe rationale for automatic rollback, which would restore known financial P0s. Do not report publication/recovery wholly verified. Surface this for focused publication recovery investigation; no manual reschedule, retry, repair or remote send performed. |

## INFRASTRUCTURE HEALTH

Monitoring snapshots are **not continuous observation**. Initial window: preflight ~05:19–05:23 UTC, deployment 05:24–05:28 UTC, follow-up 05:28–05:31 UTC; late follow-up ~20:56–21:00 UTC (Warsaw UTC+1). A tool transport interruption separated the windows. Do not infer absence of intermittent incidents in the gap.

- Railway pre / immediate / late: both APIs online, 1/1 running replicas and 0 crashed, current issue critical/warning counters zero, no failed/crashed deployments in the status window. Long-running pre-existing staged patch `9b40a405-2900-4a71-9333-6feca3f0fe84` was unchanged and never applied. RailQL schema call returned account not enabled; therefore precise API startup/runtime log searches, service-wide 5xx, CPU/RAM and restart counts are **NOT AVAILABLE** through the connected Railway account. Public targeted probes returned 200, not a 5xx rate. No claim of no startup logs or zero restarts.
- Vercel: verified production aliases, both READY. Runtime errors query returned no errors in the initial selected post-release window and late 30-minute query; runtime log group rows empty (no volume claim). Vercel detailed metrics request unavailable (HTTP 400), no aggregate 5xx/CPU/RAM conclusion. Sample Nexeloq API health RTT 231 ms pre, 235 ms immediate, 401 ms late; this is a single client HTTP sample, not p95. Sibling Finance health 278→291→1126 ms sampled, not degradation proof. Web login 440→1042→1624 ms sampled.
- Neon: production primary branch confirmed, 6h history retention (PITR), no snapshots listed, no snapshot created; do not attempt database restore. Connections 5 pre / 3 immediate (1 active, 0 lock waits, max_connections 901); late numbackends 4. `pg_stat_database` deadlocks 4→4, fatal sessions 13→13, killed 6→6; abandoned sessions 2326→2330 across deploy, unchanged afterward. These cumulative counters include all workload and cannot identify a specific request or startup condition. Representative read-only `EXPLAIN ANALYZE` on paginated linked receipt query 67 rows: planning 0.226→0.240 ms, execution 0.176→0.180 ms, 15 shared hits, zero writes; sample not whole-Dashboard p95. `pg_stat_statements` not installed, no enabling extensions.
- Telegram: persisted status 3 connected active publishing accounts, 2 active configured bot runtimes and 1 disabled; no new checks/updates in first short window, so this is DB state not a live MTProto socket test. Initial no publishing claim expired/no recent UNKNOWN/failed-post record; 1 historical UNKNOWN, 11 old RUNNING task rows (August–November), not created by release. Late follow-up warning on native reconciliation documented above. No verified ad/VP publication deadline failure attributable to release. No production Telegram send or worker restart for smoke.

## DATABASE CHANGES

No production repair/apply/rollback, manual data corrections, new business records, deletes or Telegram publications were executed. AI synchronization ran only the authorized workflow and had 0 rows to insert/acknowledge, before/after production AI aggregates unchanged. No Prisma schema/migration file changes. Both DBs checked pre/post: Nexeloq has all 297 tracked migrations already recorded, 438 history rows (legacy history included), zero unfinished and **identical rows** after deployment; Finance has all 7 recorded and identical. Existing automated pre-deploy safeguards ran under the normal deployment; no pending migration applied; no manual production migration command. No DB restore, backup mutation, infra config or staged patch apply.

## REMAINING ISSUES

1. Four historical ambiguous payment receipts (UAH 3,376.00) are intentionally excluded from recognized revenue, not cash; 2 metadata-only candidates untouched, 10 underallocated including historical sub-cent residues. Require evidence and separate approval before any repair.
2. Actual authenticated production UI smoke could not be performed; user can sign in for read-only confirmation. Candidate genuine browser tests passed locally, but no claim of live modal/analytics verification.
3. Native schedule reconciliation warning: 16 pre-existing native scheduling records awaiting local identity confirmation after the 10:18 UTC reconciliation stop; not linked to Ads/VP. No proven critical release-caused delivery regression; investigate separately without speculative resend or mutating historical data.
4. CI baseline tooling and standalone Node test failures already present on production commit 272, plus intermittent unchanged favicon assertion on first release CI attempt; retry passed the entire web-checks job. No global debt cleanup or guard modification in this release.
5. Limited RailQL/Vercel metrics, no production p95 or continuous runtime monitoring guarantee. Keep existing publication recovery policy and verify telemetry separately.

## FINAL STATUS

**DEPLOYED WITH WARNINGS** — release commit is active and alias-verified; financial ledger, allocations and balances reconcile exactly; release gates passed. Authenticated live UI smoke, full telemetry and late native reconciliation remain limited as noted. No rollback, historical repair or unrelated deployment/config action was performed.

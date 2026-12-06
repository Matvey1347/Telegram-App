# REL-011 — debt settlement integrity hotfix

Status: local candidate; **not deployed**. Baseline production and remote main:
`32d9fcbdaee72c4dda672668e9ba16b00ec28235` (confirmed through GitHub).
This is independent of PROMPT №03. No publication scheduler changes.

## Diagnosis and database ownership

Active browser/PWA/Mini App calls enter the product HTTP client
`consumer-finance-obligations-api.ts` through either the product debt screen or
Groshly's standalone web planning actions. The consumer HTTP client uses the
configured Finance API URL (or the standalone web's Finance API proxy).
`FinanceDebtController` and `FinanceDebtService` are composed by the legacy
`apps/api` Telegram bots composition root. Finance's standalone API does not
register those endpoints or own a debt model. There are no additional bot,
assistant, or quick-transaction callers of the settlement use case.

The authoritative schema is `apps/api/prisma/schema.prisma`. Neon read-only
inspection confirms Nexeloq DB production has `FinanceDebt` and Decimal
ledger transactions. Separate Finance API DB production has `amountMinor`,
`financeBotId`, and no Debt table. No cross-database migration or duplicate
standalone schema has been introduced.

Before the fix, an actual service-level PostgreSQL test on an isolated
scratch database reproduced the lost-response sequence: starting debt 1000,
two sequential attempts of the same intended 300 settlement, two ledger rows,
remaining 400. The old version CAS does not represent a business command.

## Production audit (2026-12-06, Warsaw)

Only aggregate SELECTs through Neon MCP, on the production branch:

| Diagnostic | Count |
|---|---:|
| Debt records | 8 |
| Total / active Finance transactions | 540 / 537 |
| Open / settled | 4 / 4 |
| Final settlement links / origin links | 4 / 5 |
| Settled debt missing final link | 0 |
| Linked transaction profile mismatch | 0 |
| Linked transaction currency mismatch | 0 |
| Deleted linked transaction | 0 |
| Negative remaining or nonzero settled balance | 0 |
| Final settlement direction/purpose mismatch, nonzero economic amount, or invalid cash amount | 0 each |
| Active unlinked repayment/reimbursement candidates | 29 (7 repayment, 22 reimbursement) |
| Candidate account profile/currency mismatch | 0 |
| Exact duplicate signature groups (profile/account/purpose/type/currency/amount/description/instant) | 0 |
| Same UTC-day signature groups (otherwise identical fields) | 0 |
| Same-day signature groups across all active debt-purpose transactions, linked or unlinked | 0 |

Neither matching signatures nor their absence establishes user intent, so
historical partial links/duplicates cannot be reconstructed defensibly. No
production row was repaired, inserted, deleted, or migrated.

## Contract and invariants

- The settlement POST requires a stable `clientCommandId`. A legacy client
  lacking the ID is rejected before any monetary write; refresh/update it.
- Receipt uniqueness is scoped to (finance profile, command ID) in the
  debt-settlement operation. The request fingerprint includes debt identity,
  account, canonical Decimal amount, and requested local calendar date,
  preserving omitted fields as omitted. A mismatched reuse conflicts.
- One PostgreSQL transaction creates the ledger movement, updates debt with
  the version CAS and clamps remaining principal at zero, stores the receipt
  and immutable response, and reconciles pending debt reminders. Same-command
  replay reads only the preserved response and returns `duplicate: true`.
  It does not refresh FX, move money, or notify again. A distinct command is
  subject to normal current-state validation; a concurrent CAS failure can
  be retried with the same ID. An already-settled debt rejects a new command.
- Composite profile/debt and profile/transaction foreign keys enforce
  ownership. Receipt is unique per transaction; amount and balance check
  enforce positive cash payment and nonnegative exact remaining principal.
- I_OWE produces expense/DEBT_REPAYMENT and OWED_TO_ME produces
  income/REIMBURSEMENT. Both use existing non-ordinary economicAmount=0.
  Overpayment retains full cash amount while principal floors at zero.
  Alternate active account may use the same currency only; conversion across
  differing principal/account currencies is explicitly not supported. The
  existing account advisory lock serializes settlement with account archive
  and currency mutation; currency changes are also blocked on debt accounts
  even when they have no recorded origin cash movement.
- A partial settlement with a pending reminder replaces that pending delivery
  with the updated remaining amount and version; an earlier delivered reminder
  is not recreated. Full settlement cancels pending reminders.
- Known, definitive already-settled rejection has an explicit response code.
  If receipt verification itself fails, return an uncertain 503 and require
  retry of the same immutable command. Generic concurrent CAS conflicts are
  not treated as proof that a command has failed permanently.
- Both frontend hosts persist only the submitted command payload under a
  bot/profile/command-scoped localStorage key until its outcome is known.
  Browser/PWA restart, tab close and lost responses retain the same ID and
  payload. Separate keys and storage events prevent another tab from
  overwriting an unresolved command. Replays invalidate affected read models
  instead of applying historical debt balances; successful reconciliation
  respects debt version. A cleared browser store or different device cannot
  reconstruct a lost client command ID; the persisted server receipt is
  still authoritative for the original ID.

## Lifecycle policy

New installments link to the source debt through the receipt. Generated
settlement transactions cannot be modified or deleted through generic ledger
operations. The source debt cannot be edited/deleted after receipt-backed
history exists (including when OPEN); this avoids rewriting its original
transaction using the remaining balance. Legacy debts without new receipt
history retain existing policy. Account archiving retains history and existing
open-debt constraints; subsequent settlement requires an active account of the
same currency. Explicit whole-profile privacy deletion removes receipts before
debts, then deletes the profile, in the existing transaction.

V1 portability cannot represent installment receipts and already has legacy
final-settlement restoration limitations. Export remains available and emits
a version 2 READ_ONLY document containing financial settlement history when
receipts exist. The v1 importer rejects v2 documents; import/replacement and
rollback into a profile with receipt history are explicitly blocked until a
receipt-preserving roundtrip is implemented. The database foreign keys also
prevent a replacement race from deleting newly linked debt/transaction rows.
Neither a v1 backup nor a guessed historical reconstruction is a valid
receipt-aware restore. A physical database backup preserves all new tables.

## Runtime cost

No new timers, jobs, polling, durable worker, remote calls, or connections.
The normal command adds two indexed receipt reads (preflight and inside the
transaction), one existing account-scoped advisory lock, and one receipt
insert; replay uses one indexed lookup, no
writes, no rate lookup, no reschedule. Error/race resolution adds at most one
indexed post-rollback lookup. Each debt page includes a bounded one-row receipt
existence lookup; ledger reads carry one compact source debt ID. No frontend
per-row HTTP requests or idle refetching. Durable receipts are financial history
retained for the profile's lifetime, removed only on explicit all-data deletion;
growth is one row per successful settlement, not per retry or timer. With
1 workspace / 2 or 100 channels, idle work and network are zero incremental;
10 workspaces / 1000 channels likewise. For 100 completed debt settlements,
100 receipts and at most 200 initial receipt lookups (plus normal ledger work);
channel count does not multiply expense. Neon sleep and Railway idle CPU/RAM
baseline have no new recurring workload; live production utilization not measured.

## Release and rollback plan

1. Verify generated client, schema, additive SQL in isolated PostgreSQL;
   verify unit/integration, typecheck/build and architecture results.
2. Preserve existing local audit files and scheduler hotfix. Do not deploy to
   the standalone Finance DB. Deploy the additive migration to authoritative
   API database before compatible code reads the new table; no historical data
   backfill. The two additive unique indexes cover 8 debts and 540 ledger
  rows as audited today; migration lock duration must still be monitored.
  Coordinate API/web rollout; stale assets will receive validation
   errors rather than commit a non-idempotent settlement.
3. Prior to any authorized push/release follow the repository AI-cost release
   gate (dry-run, approved bounded sync, release check and installed hook).
   This task prepares a local candidate, not a production push or DB mutation.
4. Do not drop receipts or blindly roll back to the pre-hotfix settlement
   endpoint after accepting new commands. If rollback is necessary, disable
   settlement writes until the receipt-aware compatible API is restored.
   Verify deployed commit and app/API health before declaring live.
5. Manual test on a synthetic isolated test profile: create 1000 debt, pay
   300, lose HTTP response, reload and retry (700, exactly one transaction),
   deliberately pay 300 again (400, second receipt), pay remaining balance
   (0/SETTLED), replay first request (does not regress visible current
   balance), verify transaction preview links source, generic edit/delete and
   source edit/delete rejected; test incompatible-currency account, overpay,
   other direction, old client lacking key. Verify export includes both
   settlement references and v1 destructive import fails closed. Never use
   real production accounts for these mutation tests.

## Verification results

| Check | Result |
|---|---|
| Pre-fix actual isolated PostgreSQL service reproduction | 1000 → 400 with two 300 movements (confirmed red behavior) |
| New additive migration on isolated baseline-schema PostgreSQL 17 | PASS |
| Actual PostgreSQL regression suite (two independent clients) | 10/10 PASS |
| Debt service unit tests | 24/24 PASS |
| Integrated targeted API ledger/core/debt/portability/import suites | 96/96 PASS |
| Final full API suite (excluding sandbox-only CRM localhost suite) | 677 suites / 4775 tests PASS; 23 suites / 55 tests skipped (including opt-in PG integration run separately) |
| CRM proxy suite (initial full run sandbox EPERM; separate authorized localhost rerun) | 8/8 PASS |
| Web full Vitest suite | 465 files / 2328 tests PASS |
| Standalone Finance web full Vitest suite | 84 files / 458 tests PASS |
| Targeted product frontend | 25/25 PASS |
| Prisma generate, shared build and typecheck, API typecheck/build | PASS |
| Both web host ordinary typechecks | PASS |
| Standard Next.js web builds | Both stopped after >2 minutes without progress in local Turbopack compilation |
| Standalone webpack fallback build | Bundle compiled; Next generated route type check rejected existing unchanged `buildFinanceManifest` export in `src/app/manifest.webmanifest/route.ts` |
| i18n check | PASS (existing unused-key warnings) |
| Architecture check (normal and strict) | PASS (2559 production TS/TSX files scanned; existing size warnings) |
| Code graph refresh | PASS (25821 nodes, 82150 edges; graph tool lacks SQL parser, migration independently tested on PostgreSQL) |
| Independent Grace Explorer / Turing review | PASS after remediating structured conflict/uncertain outcome and shared account-lock races |
| API lint | Existing repository errors: 15281 errors, 483 warnings |
| Internal web lint | Existing repository errors: 50 errors, 112 warnings |
| Standalone web lint | Existing legacy errors: 3 errors, 43 warnings |
| Diff whitespace check | PASS |

The isolated test setup used the baseline Prisma schema because replaying every
historical migration from an empty database hits the existing
`20260814000001` seed migration's hard-coded missing workspace foreign key.
The actual new migration SQL was applied to that isolated baseline schema;
this does not claim the historical migration chain is clean from an empty DB.
The test confirmed zero remaining synthetic debt, ledger, receipt and workspace
fixtures and stopped the temporary PostgreSQL server. No dev server was started.

Status: implementation and local financial regression verification complete; release
candidate remains local. Standard Next bundle verification is still an open release
gate; the unchanged manifest route export error on the webpack fallback was not
modified as unrelated to the financial hotfix. Production migration, AI expense synchronization,
push/deployment, and deployed-version verification have not been performed.
Existing user audit documents and publication scheduler are unchanged.

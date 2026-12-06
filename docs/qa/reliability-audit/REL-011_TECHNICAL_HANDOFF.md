# REL-011 — Groshly partial debt settlement (P0 contract defect, not production incidence)

No implementation or production repair in №02.1.

## Actual path

- `apps/standalone/finance/web/src/components/groshly-finance/planning-actions.ts:settleDebt` sends id, accountId, amount, settlementDate; refreshes snapshot after HTTP success.
- `products/finance/web/lib/api/consumer-finance-obligations-api.ts:settleDebt`; `ConsumerFinanceDebtSettlementInput` contract; `products/finance/api/obligations/finance-obligation.dto.ts:FinanceDebtSettlementDto`.
- `products/finance/api/obligations/debts/finance-debt.controller.ts:settle` resolves authorized profile then forwards to service.
- `products/finance/api/obligations/debts/finance-debt.service.ts:settle` (387–526): scoped preflight prepares FX; transaction reads debt, if SETTLED returns existing linked transaction; otherwise creates monetary transaction, CAS updates debt by profile/status/version, decrements with Decimal, sets settlementTransactionId only when fully settled, cancels pending delivery, reschedules after commit. CAS failure rolls back transaction. A partial payment leaves debt OPEN, new version, no receipt identifying that logical command. Sequential retry after successful lost response therefore is not distinguishable from intentional second installment.
- `apps/api/prisma/schema.prisma:FinanceDebt` has only nullable unique final settlement link; no per-installment receipt. Partial reminder scheduling also needs characterization (cancel pending unconditionally). Prior aggregate checks did not prove duplicates in production; no reconstruction by amount/date guesses.

## Proposed narrowly scoped fix before №08

Use domain-specific synchronously committed settlement receipt, not a background job. Stable clientCommandId created at explicit submit, persisted/retained on uncertain HTTP result; request validates profile/debt and normalized immutable amount/account/date fingerprint. Unique scoped (profileId, commandId) or (profileId, debtId, commandId) with deliberate reuse contract; same key+same payload returns original result/reference, different payload conflict; distinct command remains legitimate. Store receipt, linked ledger transaction, precise applied principal/cash amount and debt remaining/version in same transaction; handle unique-key race by retrieving committed receipt, never accept another ledger write. 1:N settlement receipt/ledger links allow partial history without changing prior ledger facts. Existing final link remains compatible until migration explicitly approved. Keep scoped authorization inside transaction, Decimal/FX/date facts, and explicit remaining reminder handling.

This can be a small separate hotfix before №08 if approved (additive migration with schema/contract/test update, no historical backfill guessed). It does not depend on a general durable worker/queue from №03; common receipt semantics may be reused later only when proven identical. Do not automatically convert atomic ledger CRUD to jobs. Require a client compatibility policy: old clients cannot be guaranteed replay-safe without stable key; do not claim idempotence for requests omitted key. Confirm actual Ultimate routing/schema before migration.

## Required tests

Disposable PostgreSQL with two independent clients: partial amount succeeds, response intentionally lost, same command retried (one transaction, exact remainder); same key changed payload conflict; intentional distinct installment; concurrent requests with same/different key and stale version; full settlement replay; overpayment preserves actual money and zero remaining; injected transactional failure rolls back all writes. Profile/workspace isolation and invalid account/date/currency; historical rates and balances unchanged. Browser synthetic fixture preserves draft/key across error/reload; successful authoritative response refreshes only affected caches. Remaining scheduled reminder correctly handled. Verify no automatic historical repair. 

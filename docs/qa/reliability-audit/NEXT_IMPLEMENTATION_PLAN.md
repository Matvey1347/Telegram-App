# PROMPT №03 — durable background operations: implementation specification

Baseline `9b0a3007`; this is a design for the next task, **not** implemented here. See [finding registry](FINDINGS.json) and [operation matrix](OPERATION_FLOW_MATRIX.md). P0 native reconcile local hotfix is prerequisite (REL-001, REL-002). Production deployment/reconciliation needs its own approval; no speculation on actual Telegram state.

## Goals and non-goals

Guarantee durable **acceptance**, recoverable progress, single logical command across network failure and retry, bounded execution and clear uncertainty. Not exactly-once remote effect where Telegram/provider cannot prove it; no claim of guaranteed deadlines during outage. Separate infrastructure from domain business policies. Keep synchronous atomic ledger CRUD synchronous; add idempotency at transactional boundary where money/remote effect requires it. No universal queue platform, no Redis/polling or new deployed worker required for first slice. No cross-product runtime imports; Groshly owns its domain cache and APIs.

### Proven reusable components

| Existing component | Retain | Gap |
|---|---|---|
| `ScheduledTaskConfig/Run/Lease`, DueTaskSchedule + WakeTimer | Persisted cadence, due dispatch; independent deadline lanes | Config can be NULL after completion, in-process event is not durable, run lease isn't effect fence; stale RUNNING history. |
| `TelegramManagedPostSendOperation`, ScheduleAdmission, NativeRecovery | Immutable post ordinal/effect evidence, sender, uncertain result | Generic command must reference, not copy, these journals. |
| `MutualPromotionWorkItem`, batch deliveries, per-post claims | Domain-specific item work and deadline ownership | Link accepted command and read progress; separate cleanup and confirmed outcome. |
| `TelegramLeadHistoryJob`, history worker | Durable scoped cursor, token/lease gate, bounded pages, pause and boot/reconnect wake | Extend fair recovery for excess channels; keep domain grants, no generic business policy. |
| `AiOperation`, `AiOperationResult`, durableVersion | Provider receipt, budget/reserve and stable validated output | Logical parent command and slot/stage id reuse; no invented actual cost. |
| `StreamResponseService` | Optional transport for client progress | It cannot be source of truth; disconnect/cancel semantics currently inconsistent. |

## Contract first (proposed, not current API)

Design API version and shared serializable progress DTO **before** frontend/backend split, following product boundaries. Explicit domain endpoint accepts typed payload and idempotency key; example envelope: `{clientCommandId, expectedVersion?, input}`. Server validates permission/scope, payload/version, immutable tenant+actor; commits intent and domain admission as one local transaction. Return HTTP 202 with `{operationId, kind, state, revision, acceptedAt, progress, domainRef?}`. The same key with identical normalized payload returns the same operation; different fingerprint returns conflict. A pending response must not be treated as business success.

- `GET /operations/:id` (or domain-scoped equivalent) returns minimal phase, counts, progress revision, result references/error category; no secrets, private content, raw exceptions or cross-tenant references.
- List active and recent operations by authenticated workspace/profile, optional kind/domainRef filter and cursor; no full historical payload list. Retry and cancel endpoints explicit scoped authorization, expected revision, policy-specific transitions.
- A client may disconnect, reopen browser, reload PWA or switch workspace: persisted operation receipt restores active progress. One visibility/active-only bounded status refresh or existing SSE/version event; reconnect resumes from known revision, terminal stops. No idle polling/per-row requests. Use Nexeloq query key factory / Groshly product-owned key factory separately, narrow resource+derived invalidation only when operation projection changes. Successful HTTP admission never clears uncertain operation details.
- Error taxonomy: rejected admission, retryable before remote, definitive rejection, unknown remote result, permission or invalid policy, partially successful, completed, canceled before effect, canceled with completed subset. Display accepted instant vs actual confirmed timestamp. Status codes remain backwards compatible in domain migration slices.

## Proposed persistence and ownership design

Start with two actual HTTP workflows that lack durable identity: unified import (DB-oriented bounded stages) + channel import or invite registration (external read/write phase). Compare actual semantics before extraction; prefer a product-scoped technical module and shared neutral contract only when repeated. Do **not** rewrite already durable publication/lead/batch workers.

A potential common receipt within Nexeloq: id, workspaceId, actorUserId (authorization binding), kind, clientCommandId unique with tenant/kind, normalized payload hash, versioned typed payload reference (minimal, encrypted/protected where required), state, revision, acceptedAt, updatedAt, completedAt, nextDueAt, cancelRequestedAt, claimOwner, claimEpoch/generation, claimExpiresAt, domainRef/result summary refs, sanitized error code. Required unique and indexes: scope/kind/key; due query (state,nextDueAt); owner+lease expiration; workspace+state+updatedAt+id; per-step immutable identity. Never trade stable tenant keys for convenience. Use existing domain table if payload+state already present, avoid dual sources of truth. Add ledger settlement receipt separately in №08 (REL-011) with 1:N relation, not generic worker.

Proposed transitions: ACCEPTED → RUNNABLE → RUNNING(epoch) → stage COMMITTED or retry WAITING(nextDueAt) → SUCCEEDED / PARTIAL / FAILED / CANCELLED; UNCERTAIN explicitly blocks replay of the affected remote operation. Cancellation: request flag, no newly admitted stage, finish/record already accepted effect; no arbitrary rollback of legitimate earlier effects. Abandon old run telemetry only after checking ownership, current state and durable receipt; history is not lock.

### Claim and fencing

- Atomically claim one bounded due item with current revision/expected state, owner token and monotonically incremented generation; all local state changes use scope + current generation + live expiry (transaction or CAS). A replaced worker cannot commit; check before new external effects and after async reads, no owner-only renew after expiry.
- Renewable lease reflects actual active progress and bounded RPC, never indefinite renewal of blocked Promise as proof. Cancellation/lease loss signal to async-safe transport, prevent additional effects. **Never release a live started send merely because waiting deadline passed**; persist STARTED/UNKNOWN until evidence/definitive rejection. Separate stopped waiter from remote operation in status.
- For claims already present in post/journal, use current domain mechanism; no second arbitrary ownership layer that bypasses it. For remote edit/delete, original sender and exact identity, verify acknowledgement and only then project local state. Unknown isn't proof absent.
- Persist `nextDueAt` updates/admission/dirty version with domain mutation. Bootstrap scans nearest due + expired claims with bounded indexes. Race-free recomputation: CAS on config version and domain dirty generation; if unchanged due but dirty generation advanced, do not silently return. EventEmitter may optimize local wake, but another host/restart needs durable due marker plus supported wake mechanism. Design one bounded failure-triggered recovery, no global idle poll. If multi-replica wake cannot be guaranteed without a supported durable notification, keep explicit single-runtime contract and document next architecture slice; do not overpromise.
- Each family handles failure independently; ready publication wakes separate from analytics/delete/identity. Existing timer is nearest persisted deadline; on query error independently retain earlier timer and retry exact failed family. Local hotfix addresses known NULL-loss, not all interleavings; test cross-process/restart.

### External effects / retry

Idempotency-keyed stages (operationId + domain item + stage + payload/version); before external call persist stable intent, actual provider reference or random ID if protocol supports it, never reuse mismatched payload. Persist acknowledged remote IDs/receipt before advancing. Safe retry only when proof rejected/no effect or known stable idempotency semantics. Transport timeout/network unknown → recovery read using exact identity/source/time/complete window, or operator review. FloodWait honor definitive retry-after and budgets; exponential bounded backoff with jitter/fairness and attempt ceiling, nextDueAt persisted. No new sends to resolve ambiguity. AI provider cost: keep UNKNOWN reserve, gateway durableVersion result reuse for same stage; don't generate new paid plan/text because media failed. Reconcile via existing receipts and bounded references.

## Implementation sequence

1. **Characterize P0 and contract** — run local hotfix regressions and review; classify 241 pending, distinguish MISSING/UNVERIFIED/observed; do not change prod configs/rows. Freeze API DTO and state diagram, write one integration fixture for each selected workflow.
2. **Technical admission + status** — use existing Prisma/schema/migrations conventions, query scoped indexes, compact DTO, idempotency validation. Additive migration only if necessary, separate migration review/real DB integration on disposable database; keep old endpoints returning backward-compatible result or new opt-in accepted-envelope endpoint. Feature flag/registration by domain, no generic worker admission until caller switched.
3. **First workflow** — unify approved import manifest identity (System Bot single/multiple existing capture unchanged); persisted result mapping and bounded stages. Transaction writes domain item and progress, source revision scope. Browser reload progress. Test stale preview and cancellation after stage.
4. **Second workflow** — channel import / invite creation: explicit permissions after claim, remote intent and evidence; checkpoint committed item and terminal unknown. Compare common behavior; extract only duplicated technical mechanism. Keep domain typed request shapes.
5. **Fencing/recovery** — integrate runner only with explicit safe boundaries; test two clients with loss mid-execution; make restart scan/retry bounded and fair; release config claims only when genuinely safe. Separate post batch deletion if it gates future deadline (#04).
6. **Frontend** — reusable status presentation at product-owned layer, query scoped ID/progress; known response reconciles affected entity, derived narrow invalidation; browser close detaches, reload restores, explicit cancel with clear consequences. No generic hooks crossing products.
7. **Rollout** — local synthetic flow → CI PG/browser with fixture fault injection → separately approved staged rollout, verify deployed SHA and read-only health and queue/UNKNOWN aggregates, no auto repair of historical rows. Migrate existing active operations only where domain evidence proves identity. Set old paths read-only/compatibility, remove after clients switch; no parallel conflicting worker paths.

## Tests and definition of done

- Same normalized key + payload and different-body rejection; authorization scope and role tested by authenticated local fixtures; no payload/log leaks; typed statuses.
- Accept then HTTP close before/after commit; browser reload/workspace switch; process restart before stage, after commit, after remote ack before projection; two concurrent clients where only one claims; late result fenced; lease renewal failure; expired lease cannot renew; durable wake after event race, no clean idle store queries/writes.
- Cancel before accepted effect/no new stages; unknown is not resend; explicit retry-after vs terminal, partial result preserved; no duplicate cash or AI expense, repeat receipt returns same outcome.
- 100-channel/1000-channel bounded batches, N+1 analysis, no per-channel recurring process, no new idle polling or unbounded storage; verify all publication deadline gates before any scheduler transport change.
- Validate schema and migration locally, API tests/build/typecheck, web lint/typecheck/test/build as relevant, architecture strict, scoped lint delta, Graphify update, independent Turing Review. Full user-flow matrix applies; do not replace external/PG tests with mocks that only check calls.

## Cost / retention

No extra DB reads in truly idle registry. Admission one durable write (plus existing business transaction) and a few indexed scoped checks; each actual stage ~claim/read/checkpoint within domain transaction; one due family timer, bounded concurrent work. For 2/100/1000 channels, actual effects scale O(C) and stages O(C*items), not O(C*elapsed minutes) scans. Batch progress counters and reads; don't write every heartbeat percentage. Leases per in-flight batch only, terminal summary once; retention separate from durable business effects. Keep UNKNOWN/admission/evidence until reconciliation or explicitly approved retention; terminal operation metadata bounded by policy and dependent consumer requirements. Do not delete cash/AI/Telegram evidence; historical reports require aggregated windows. Verify Neon sleep with no queued/retrying work, Railway baseline and network against measured 24h in main report.

## Roadmap dependency order

- **02-hotfix** separate change ahead of №03: targeted recovery + CI, explicit release authorization needed.
- **03** durable technical operation envelope, worker fencing, restore UI; **03.1** semantic branded icon/report contract independent of business policies.
- **04** remote uncertainty/deadline publication recovery and single report by workspace/channel; **04.1** refill logical slot stages/reuse text/cost.
- **05** ad/VP placement authority, actual vs requested time; preserve allocation revenue already fixed.
- **06** analytics definitions and coverage, cost/retention; **07** naming/link intent; **07.1/07.2** source grants, gap recovery, dedup and evidence/market aggregates.
- **08** urgent sub-slice partial-debt idempotency before broad shared expense UI (P0 source defect, no production data repair); **09** recurring/account/category/quick creation; **10** current-session auth/hydration E2E; **11** multilingual emoji selection; **12** Nexeloq shared UI/responsive; **13** Groshly assistant durable turn; **14** final independent integration/CI flakes/dependency cleanup; **15** speech recognition; **16** organic traffic definitions; **17** infrastructure cost and safe transport optimization. Numbers unchanged. No unsupported dependency upgrades or migration to serverless until runtime evidence.

### №02.1 candidate context (2026-12-05)

Candidate `3270f7ad` includes bounded recovery, distinct timer/query generation, independent sibling rearming and shutdown dispatch guard; automatic reconciliation retains uncertain imported MISSING records. Hosted CI/production gates must finish before calling it deployed. REL-003 remains open; same-key unchanged-snapshot/cross-process dirty signals and true per-effect ownership fencing still belong to №03. REL-011 can be an independent synchronous atomic receipt hotfix; see [technical handoff](REL-011_TECHNICAL_HANDOFF.md). Do not implement №03 until explicitly requested.

First release `3270f7ad` live and 4 successful new runs observed; continuation postponed because overdue raw timestamp collides with existing terminal occurrence. Second scope-bound candidate `32d9fcbd` retains retry wake on same raw notification, creates fresh occurrence identity, prioritizes UNVERIFIED in same batch; gates pending. This is not REL-003 durable fencing or full cross-workspace fairness.

### Final №02.1 handoff

Production final SHA `32d9fcbd`. Both scoped releases exact hosted CI green. Follow-up at 22:14 Warsaw: 7 completed SUCCESS, 175 checked, 32 verified with remote IDs, ready UNVERIFIED 0, ready MISSING 65, pending wake and no claim/lease or new RUNNING. Final status DEPLOYED WITH WARNINGS (one authentication-related LOCAL task failure, delivery NOT OBSERVED). REL-001/023 observed recovery, REL-002 scoped CAS deployed; REL-003 remains P0 (early lengthy RUNNING and expiry/cancellation must have durable ownership proof). Preserve terminal occurrence vs raw readiness separation, fixed retry, no speculative send; continue №03 only when requested. REL-011 handoff independent.

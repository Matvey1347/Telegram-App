# NEXELOQ & GROSHLY — Global System Reliability Audit (PROMPT №02)

**Date:** 2026-12-04, Europe/Warsaw · Baseline production SHA `9b0a300773305a430d5507bc51a64a538d8617fa`

**Scope:** independent source/runtime/DB/CI review, narrowly scoped local hotfix, no deployment/push, no production mutations, no Telegram operations. Main integrator, Grace Explorer (runtime), Knuth Performance (analytics/cost), Parnas Structure (flows, boundaries and tests), Turing Review (read-only integration review). Source navigation via existing Graphify graph (25,687 nodes at start); source + logs + bounded database aggregate are evidence, graph edges alone are not. See [findings](FINDINGS.json), [operations](OPERATION_FLOW_MATRIX.md), [tests](USER_FLOW_TEST_MATRIX.md), [next step specification](NEXT_IMPLEMENTATION_PLAN.md).

## 1. BASELINE

- Local branch `codex/ad-sales-financial-integrity-release-20261204`; HEAD and cached origin/main exactly baseline. GitHub comparison of baseline against actual main: identified identical, ahead=0, behind=0. Local pre-existing diff: only 94 added lines in `docs/qa/AD_SALES_FINANCIAL_INTEGRITY.md` (post-release user documentation), preserved.
- Railway ALL API production: both Nexeloq API and Finance API deployment status SUCCESS, commit exact baseline, created 04 Dec 05:24:33 UTC. Vercel production deployment list for SHA: `nexeloq` and `finance_web` READY, main, created 05:24:35 UTC. Previous deployment f38dd75a. This verifies deployments, not functionality of each endpoint. Actual production aliases were verified in previous release report. Git CLI network failed DNS; authenticated connector comparison supplied remote evidence.
- Prior financial release protected 67 receipts/67 cash transactions, dates, historical FX, balances of 10 accounts. No migrations by release, no historic repair. No repeat of that refactor.
- Reviewed AGENTS technical hosts, PRODUCT_BOUNDARIES, execution plan relevant slices, runtime/cache standards, publication reliability gates, financial release QA, current main and standalone Prisma contracts/migrations and CI workflow. No schema changes in current audit.
- Authorized production UI smoke **NOT RUN**: prior release had signed-out browser; no current authorized session established. Health/deployment status and SQL do not substitute for signed-in browser.

## 2. Executive summary

The audit identifies actual causes that structural rules and thousands of tests did not protect against:

1. **PRODUCTION P0:** a transient TLS database failure at a precise scheduler handover caused permanent loss of a due-work wake. Recovery only ticked already-persisted non-NULL timestamps. Read-only SQL confirms 241 ready candidates without any active claim. This is a stopped reconciliation lane, **not 241 lost posts**.
2. **Durability gap:** browser stream/HTTP response and in-process execution are repeatedly used as command lifecycle. Persisted domain effects and progress are not consistently linked to one durable command. Restart/reconnect/lost-response conditions differ by domain; some good durable patterns already exist, so no new generic queue is justified.
3. **Ownership gap:** lease renewal failure isn't cancellation/fencing; timeout of waiting isn't termination. Existing per-post send journals and deadline isolation are valuable and must be preserved, not bypassed.
4. **P1 production semantic mismatch:** network history is weighted per-post mean; network card sums channel means. Real 7-day snapshots reproduce 0.8–1.1k vs 6.2–7.1k. Missing observations hidden by postsPublished count.
5. **P1 production AI refill:** report matched exact autonomous run; 70.44% of cost tagged failed-publication despite all provider operations SUCCEEDED. 20 saved text results lack image; next run re-derives deficit instead of reusing logical slots. Need retry missing stages, not more paid attempts.
6. **P0/P1 source-based Groshly:** partial debt settlement lacks stable installment identity, existing-debt selection dropped at API mapping, binary rounding and premature UI draft clearing. These are contract defects, not proof of damaged production ledger. Prioritize №08 P0 slice before broad UI.
7. **CI baseline defects:** Node20 missing Promise.withResolvers in test, architecture job missing Prisma generation. Local Node24 and generated client masked both. Patched locally, no changed production runtime for CI fixes.

### Classification

Registry has 22 IDs with severity, evidence, affected files, reproduction/required fixture, impact, fix, dependencies, tests and target prompt. **PRODUCTION_CONFIRMED** means directly observed aggregate/log or CI; **SOURCE_CONFIRMED** means deterministic code contract/interleaving, not observed incidence; **RISK/LIMITATION** requires regression before architecture migration; **OBSERVED_FLAKE_CAUSE_UNCONFIRMED** means retry outcome but indeterminate mechanism.

| Critical findings | Severity | Evidence and next |
|---|---|---|
| REL-001 missing reconciliation wake | P0 | production correlated TLS warning; local red/green, hotfix candidate |
| REL-002 CAS loss + residual dirty-event race | P0 | source/CAS regression; #03 durable wake semantics |
| REL-003 lease loss / late promise | P0 risk | source & 11 stale RUNNING; per-effect fencing #03/04 |
| REL-011 partial debt replay | P0 source defect | atomic version but no command receipt; #08 priority; incidence unknown |
| REL-004 stale/incomplete identity | P1 | history completeness/fairness #04 |
| REL-005 direct VP mixed historic/future edits | P1 | metadata-only updateCompleted vs remote child schedule #05 |
| REL-006/007 no durable accepted workflow / link intent | P1 | NDJSON callers, remote-first link projection #03/07 |
| REL-008/022 transport and batch deadline risks | P1 | pool/mutation deadlines; preserve pinned Teleproto; #04/17 |
| REL-009 metric mismatch | P1 | production snapshots #06 |
| REL-010 paid stage reuse | P1 | exact report + persisted artifacts #04.1 |
| REL-012/013 Groshly shared expense and form | P1 | contract path + mutation lifecycle #08/09 |
| REL-015/016 CI | P1 | actual GitHub logs, local fixes #02 |
| REL-014/017–021 category, flake, lead gaps, cost, integrity, cash UX | P2 | see register |
 
## 3. P0 native reconciliation incident — confirmed root cause

Timeline (Prisma timestamps are UTC; shown also in Warsaw UTC+1):

| Evidence | Value |
|---|---|
| Last SUCCESS started | 10:18:02.911 UTC / 11:18:02.911 Warsaw |
| Last SUCCESS finished | 10:18:07.424 UTC |
| Task config updated | 10:18:07.618 UTC |
| Railway warning timestamp | **10:18:32.823 UTC** / 11:18:32.823 Warsaw |
| Sanitized exact warning | `Could not refresh telegram.managed_posts.reconcile_due: Invalid prisma.telegramManagedPost.findFirst() invocation: Client network socket disconnected before secure TLS connection was established` |
| Neon at 22:16:18 Warsaw | enabled=true, nextScheduledRunAt=NULL, scheduledClaimExpiresAt=NULL, active lease 0 |
| Ready by actual predicates | 16 SCHEDULED UNVERIFIED (13 TELEGRAM_NATIVE, 3 NULL scheduleMode), 225 SCHEDULED MISSING native, 0 published dependent-repair ready; total **241** |
| Historic RUNNING | 11 (Aug–Nov), not current lock; 95,220 SUCCESS and 3,316 FAILED historically. No active or expired task leases/claims in sampled config set. |

**Causal chain** in baseline code: `ScheduledTaskRunnerService.advanceOccurrence` sets nextScheduledRunAt=null for dueDriven and clears config claim (L211–235). `ScheduledTasksService.runIndependentOccurrence` finally calls refreshDueDrivenTask (L139–156); the observed domain query TLS error is caught, WARN logged, and next wake scheduled. WakeTimer selects only enabled **non-null** due timestamps (L28–55). `tick` similarly only reads persisted due. Thus task successfully ended, next domain query didn't establish wake, then the scheduler excluded reconciliation. Other tasks can run normally without ever re-resolving this key. Startup/event may rearm, but none sufficient in observed window. Actual Railway WARN temporally correlates with config's last advance, SQL null and absence of later runs. This is stronger evidence than a hypothetical race; network disconnection origin upstream not established.

Secondary mechanisms:
- CAS count=0 ignored in baseline `DueTaskSchedule.refresh`; losing concurrent update could silently discard needed rearm. Different scenario; no direct evidence it caused this incident.
- Event notification refresh failure originally armed timer whose callback only ticked; normal scheduleNext replaced recovery timer and vice versa. Active claim skips refresh; owner completion normally refreshes, but error can lose signal. Residual same-process stale unchanged branch concurrent with older write and cross-process EventEmitter signal loss remain #03. No evidence active lease prevented this specific incident.
- Renew every 60s in executeClaimed; warning only on lease failure, definition.execute context lacks abort/fence. Lock renew by owner only. Identity pending work uses 45s Promise.race returning zero result while read allows 60s and can continue. Claim stamp is lastCheckedAt (45s/30m) not owner generation; late result guard checks remote IDs but not owner. Stalled edit/delete/cleanup may renew indefinitely. Confirmed code mechanics; no proof actual long operation created duplicate external effect in incident.
- Selection predicates align for 241 ready; processing sorted by oldest schedule vs due ordered by last check, 25 per workspace. Historical MISSING can delay fresh confirmations. PUBLISHED/deleteAfterHours without deleteAt backfill not included in nextDueAt, can depend on unrelated wake. Neither explains NULL with 241 ready.

### Local candidate, not live

Only scheduler service, wake timer and due schedule changed: retry failed **specific due keys** from fresh domain state on existing 30s error backoff; failure timer independent of earliest actual publication deadline; coalesces by key; successful resolution re-arms independently, retries only after known failure. No global cron/polling. Bounded two CAS reads, second loss becomes failed refresh recovery, active claim protected. Shutdown guard; clean idle unchanged. Added local fake-clock + stateful Prisma regression from null persisted timestamp to saved future due then actual dispatch; timer collision and CAS regression. Before fix 2 new tests FAILED (recovery not called, normal scheduling erased recovery); after fix they PASS. See test results.

The candidate does not change Telegram transport, data or scheduler ownership semantics, nor automatically repair records. Residual risks above remain. Subsequent repeated refresh failures are requeued via allSettled without a new per-attempt warning; retain initial warning and add bounded operational failure telemetry only if needed in №03 (no production telemetry expansion here). A production rollout must verify deployed version, read-only task wake/candidate progression and remote evidence; never replay unknown content as part of smoke. No deployment authorized.

## 4. Architecture / actual runtime map

Nexeloq Next route groups → domain feature hook/client (query keys/workspace provider) → HTTP controller + membership/DTO → domain service transaction/read model → Prisma Neon Nexeloq → low-level Telegram shared adapter or AI gateway → operation-specific journal/reconciliation → scoped server response and React Query cache. System bot runtime core infrastructure; composition root wires product adapters. Shared package is stable contracts only. Consumer Finance business models in Nexeloq Prisma are **distinct** from internal Finance and standalone Finance schema. The latter has its own app module, bot, auth, ledger/billing runtime and Finance Prisma; full Ultimate controller is composed in Nexeloq telegram-bots module from products/finance/api. Standalone Groshly web can route compatibility API via configured proxy; current actual routing/session not browser-verified. Do not infer consumer ledger empty from standalone Finance DB alone.

The 19 architecture policy tests and strict checker passed at baseline (2,557 files), including standalone hosts. File concentration persists near 800 lines: checkout799, finance controller800, direct VP service793, Finance ledger788, post identity/publisher787; service touched by hotfix crosses warning 500 but <800, no increased ceiling. Structural health must not replace behavioral tests. No new product exceptions or general framework.

### Publication, Ad Sales, VP and Telegram

- Native scheduling admission fingerprint before remote, original sender and IDs, transaction projection/release; replacement PREPARED/STARTED/ACKED/UNKNOWN. LOCAL send journal immutable post/ordinal/hash/source, durable STARTED before external, ACKED before next; per-post claims/deadline fence. Preserve these.
- Direct VP plan top-level scheduledAt wrongly decides whether edit is historical even when child future; updateCompleted updates JSON/status but not managed child and remote. Per-channel variant schedules existing managed post before projection but does not recompute aggregate nextDueAt. Whole replacement removes old before new succeeds; exact deletion checks not consistently used. #05 individual placement revision and remote verification, retain accepted UTC contract.
- Folder VP activation creates persisted delivery/work items (baseline/publish/finish) in transaction, then external work, separate publication lane; active folder time edits rejected. Batch lifecycle publish+delete share family; claimed counts ≠ confirmed, split as necessary. Keep analytics/deletion/notification separate.
- Ordinary missing recovery: first classify complete/incomplete remote read by original account/channel/queue/history exact IDs and timestamp; pending scheduled vs confirmed published vs definitively absent vs uncertain. Only authoritative absence with safe ownership permits explicit draft/recovery; never auto-resend UNKNOWN. Ads/VP separate revenue-critical policy and evidence. Preserve actual scheduled metadata and user's intended slot even on failed edit.
- Teleproto alias pinned 1.228.5 in package/lock; process-local lease and ref-count pool, autoReconnect false, 3 connect attempts. Failed destroy retains lease; one borrower abort closes physical socket shared by sibling, some mutation paths lack bounded deadline/close. Cross-runtime account ownership not persisted. Transport review supports retaining Teleproto now: observed incident is DB scheduling, not library version. Add failure classifications and transport deadline/fence tests first; consider upgrade/alternative only if actual measured compatible fix and regression proves need. Bot API uncertain outcome without idempotency key remains explicit; no strategy promising exactly once under outage. No changes to dependencies.
- Reporting requirement #04/03.1: one aggregated daily workspace Telegram report; all channels, scheduled vs confirmed accepted IDs, timestamps, missed (complete authorized evidence only), awaiting confirmation, partial/error. Distinct status buckets and links to domain details; no sending real content again for verification; aggregate once and render by product locale. No reports implemented now.

### Ad financial preservation / UX

Repeated SQL current (all active linked population): 67 active and 67 linked; 240 allocation rows; 1 without allocation; 10 underallocated, 2 overallocated, 1 settlement mismatch, 1 cash/receipt conflict, union **4**. No join workspace mismatch in sampled payment/account/sale/placement/allocations. Previous release exact fingerprints/10 account balances are retained in prior report, we did not rehash each account. No repair. Dashboard shows confirmed, scheduled, excluded from revenue, unallocated cash and cash requiring review (source lines 238–264, localized labels). PaymentAllocationEditor explicitly says cash remains on account; shows overallocated, currency mismatch and unallocated. Generic "Cash requiring review" is less actionable than exact reason per receipt; recommend reason taxonomy + secure domain link after authenticated UX check. Not a reason to change old rows. Cash flows retain actual date/FX; recognized revenue on eligible placement date.

### Network and analytics production evidence (#06)

History SQL nearest non-null observation at 16–32 hours, adjusted own/manual views, uses AVG across posts and COUNT of observed posts. Network summary uses sum of channel average views. These are different estimands; neither should be silently renamed. Bounded 7 UTC day production aggregate (largest eligible All network 9 channels; EXPLAIN cost 884.39, uses channel/date + snapshot indexes; no raw records):
 
| UTC day | observed channels | published / observed | mean per post | sum of channel means | total observed |
|---|---:|---:|---:|---:|---:|
| Nov28 | 7 | 30/30 | 1016.93 | 6361.50 | 30508 |
| Nov29 | 8 | 93/93 | 879.24 | 6477.55 | 81769 |
| Nov30 | 8 | 38/38 | 1054.21 | 7138.03 | 40060 |
| Dec01 | 8 | 45/42 | 937.67 | 7110.85 | 39382 |
| Dec02 | 8 | 42/42 | 948.90 | 6764.50 | 39854 |
| Dec03 | 8 | 97/97 | 822.21 | 6197.85 | 79754 |
| Dec04 | 0 | 31/0 | NULL | NULL | NULL |

The immature last-day cohort is naturally not observed yet, not zero reach. Define per-post weighted mean = sum observed views/N observed posts; sum channel means = sum of each channel mean over observed posts; total = sum observed views. Show coverage/channels/published and missing separately, align date window and timezone. No arbitrary multiplier. Subscriber snapshot absence also reduces aggregate. Campaigns recompute derived KPI from already stored counters, daily scans all eligible nonexcluded campaigns without age bound, admission baseline up to 2 reads/post. VP deltas and incomplete invite windows not confirmed conversions; distinct attribution model. Full dashboard, campaign freshness and every individual VP analytics path not fully checked. #06 real DB and browser labels.

### AI autopilot production evidence (#04.1)

`ScheduledTaskExecutorService` calls processDueBatch(1): selects **one eligible channel/settings**, not one post. 10-day low-stock trigger, 20-day schedule horizon, min(150,ceil(daily*50)) draft reserve; max40 schedule slots/run, reserves max10 fresh, attempts (not successes) budgeted, batches ≤10. Review mode/quotas/zero newly saved/error/lease loss stop; next check 6h errors, 2h clean incomplete, 24h otherwise. Exact user report matched single persisted 3 Dec run:
- PARTIAL, 15.52 min, 36 requested via 4 TestRuns (3 PARTIAL,1 FAILED); 28 persisted publication outputs: 8 READY saved text/image, **20 media FAILED unsaved with text and no image ref**. 23 stored failure entries; 3 distinct report error codes IMAGE_GENERATION_FAILED, GENERATION_FAILED, AUTOPILOT_STAGE_FAILED, not 3 affected posts. 122 ready drafts, 20-day coverage, +36 scheduled.
- 165 operations all SUCCEEDED in AiOperation; no UNKNOWN in this run. Category breakdown:

| Stage | failed-publication bucket count / cost USD | successful-publication count / cost USD |
|---|---:|---:|
| image | 20 / .298745 | 8 / .119575 |
| review | 31 / .0609054 | 8 / .01629825 |
| search | 37 / .19834883 | 13 / .062040785 |
| text | 31 / .09546345 | 11 / .0375735 |
| totals | 119 / .65346268 | 40 / .235487535 |
| planning shared | 6 / .03869655 | — |

Total .927646765 USD; failed bucket 70.44%. Not provider failure or all wasted; linkage determines bucket. Exact persisted text outputs are reusable in principle; content not read/exported. Autopilot fresh invocation uses random operationId, planning/partial checkpoints do not serve stable slot resume; derive new deficit rather than resume missing media. AI gateway already has durableVersion typed result pattern (lead uses it), budget caps/reserves and UNKNOWN policy. Propose stable slot/attempt/stage receipts, reuse paid text, media retry only where definitely missing, bounded fair channels, stock target and old ready drafts first, one aggregate report. No provider/budget change. Exact external provider constraints/pricing not verified.

### Lead Discovery (#07.1, #07.2)

Strong reference pattern: source+workspace composite, observation dedupe externalMessageId, actor/grant and source policy, history cursor 90d max1000 pages*50, workers2 claim/lease 2min, startup/reconnect wake, pause drains admitted page; queue analysis workers2, lease15min, durable AI result. Monitor cap20 recovered sources/account, marks remaining gaps, no hidden assumption complete; registry full clear at >10k and linear per event. Extend fair bounded persisted gap recovery, keyed registry, for 100/1000. Link-only entry: preview then user selects/resolves authorized account, explicit processing policy/paid AI grant, own-channel opt-in. Dedup advertisers and CRM using confirmed source identity; reactivated client via confirmed CRM history, classify probable ad/reciprocity with evidence and PENDING, not confirmed payment; preserve source scope/privacy, public commercial contacts only, no automated bulk outreach. Market activity counts with known observation coverage; daily aggregate Telegram report. Queue production aggregate 445 NEEDS_METADATA, 613 NEEDS_MEDIA_ANALYSIS, 76 NEEDS_REVIEW, 3 WAIT_AUTH_RECHECK, 3 FAILED, 3 COMPLETED; 2 COMPLETED history jobs. Status backlog is not by itself defect; no automatic AI budget/work triggered.

### Groshly (#08–#13)

- Source-confirmed partial settlement contract defect REL-011: ledger transaction created each partial, OPEN debt has no direct settlement link for that payment; CAS version not stable command identity. Full settle prior linked receipt only. Repeated lost response can be counted as new payment; pending reminders canceled even with balance remaining. Production 8 debts, no settled-without-link/invalid profile join; duplicate partial incidence not inferable safely. #08 P0 prior to other finance UX, atomic receipt+1:N links, separate migration plan.
- Shared expense UI debtId/debtAmount shares computed but raw persistedDraft sent; adapter drops selected existing ID and DTO always creates debt. JS Number ownShare vs exact Decimal can reject 0.30-0.20; actual shared expense edits unsupported while demo UI supports. Transaction preview/economic vs actual amount must use server contract; linked edits/deletes fail closed until explicit policy. Form clears before async save, error cannot restore. See fixtures in matrix. Avoid broad financial refactor.
- Existing recurring occurrence unique schedule tuple + version/revisions and transactionally advance; account and necessity mapping present. Tests prove exact replay; need actual browser account change/reload, overdue/DST, lost response. Category items are receipt details, no separate economic multi-category allocation. Quick creation/investment/refunds partially reviewed.
- Authentication: current-mount verified startup `isFetchedAfterMount && !isError && authenticated`, cache restoration flag alone doesn't start dependents; test compatibility fix does not change auth. Browser/PWA/Mini App and landing flash require synthetic signed/expired E2E, no live auth claim.
- Assistant chat persisted chat/turn id + partial/complete state and attempt CAS, abort on disconnect saves partial FAILED, retry after PENDING timeout/manual; no durable automatic resume. Actual mobile keyboard/safe areas/rendering not inspected live. #13 per-turn durable result recovery and UI; #15 speech later.

### Shared frontend and emoji (#03.1, #11, #12)

Nexeloq shared query provider default staleTime4min, keepPreviousData, reconnect refetch, no persistent cache in live production mode; product-specific Finance query keys and startup gate. Use authoritative returned entity, invalidation of only affected list/detail/derived models; no per-channel polling or universal root reset. Canonical modal draft session/picker scoped by workspace, clear after success. Test switching while requests in flight, PWA refresh, offline, responsive, pull-to-refresh, keyboard rather than assume component mocks. Cross-product hooks forbidden.

Use current ResolvedEmoji, iconToResolvedEmoji, IconAvatar, workspace premium packs + archive/reuse, existing HTML custom emoji renderer and send helper fallback only definitive Telegram 400 custom-emoji rejection. For #03.1 define versioned branded semantic pack registry with approved assets (success/warn/error/schedule/revenue/analytics/delivery/sync), locale-owned report presenters, sender capability/fallback Unicode ALT and no speculative repeat after unknown. Keep frontend hydrated presentation, no new icon HTTP per entity; shared renderer not shared business rules. Validate escaping, unsupported sender, locale, aggregate report and fallback. Assets not created now.

## 5. Production database integrity audit

Neon SELECT-only against named default production branches for Nexeloq DB (neondb) and Finance API (finance_runtime). Metadata, count/joins over bounded known tables and non-executing representative EXPLAIN; no raw identity, content or credential outputs. Reads at 22:15–22:30+ Warsaw; snapshots not synchronized transactions across DBs. Catalog constraints validated does not prove semantic integrity/authorization for every API.

| Catalog / size | Nexeloq | Finance API |
|---|---:|---:|
| public tables | 229 | 12 |
| foreign keys | 561 | 12 |
| unvalidated constraints | 0 | 0 |
| indexes / unique indexes | 938 / 444 | 41 / 30 |
| invalid/unready indexes | 0 | 0 |
| migration history rows / incomplete | 438 / 0 | 7 / 0 |
| branch logical bytes (provider metadata) | 1,271,242,752 | 57,647,104 |

**Nexeloq targeted invariants** (actual counts):
- Posts: 0 managed/channel workspace mismatch, 0 scheduled without time, 20 PUBLISHED without publishedAt, 0 of 20 VERIFIED, 17 no message IDs. Classification/legacy/origin evidence needs separate review; not definitive missing posts. No duplicate non-null remoteImportKey within workspace/channel. Sample due query uses TelegramManagedPost_status_scheduledAt_idx, sort by lastCheckedAt/id, estimated 5 rows, cost123.35 (EXPLAIN not runtime).
- Scheduler: above P0, 11 historical RUNNING, expired leases0, expired claims0, owner/expiry inconsistent0; 24h 1,159 runs, 1,133 reconciliation (97.8%), 0 FAILED by status despite refresh error; illustrates misleading run terminal semantics. History stale status vs lease distinct.
- Send operations: ACKED102, UNKNOWN1 (Nov17); native recovery ACKED185, admissions0. Preserve uncertainty and exact evidence. AI SUCCEEDED4596, FAILED21, UNKNOWN42 overall; UNKNOWN reserves unresolved, no invented actual expense. Lead job history and queue above.
- Ad Sales invariant counts above: active 67 linked 67, no cross workspace in payment→sale/account or placement→sale/channel or allocations links (240), 4 ambiguous union of 2 overalloc/1 mismatch/1 receipt conflict. No automatic data repair. No unsafe query runs to bypass product access.
- Consumer Finance records in main schema: 2 profiles, 4 accounts, 538 transactions, 8 debts, 9 recurring payments, 50 recurring occurrences, 0 assistant turns. Transaction→account/category profile mismatch0; debt→account/origin/settlement profile mismatch0, settled without link0, OPEN nonpositive0; recurring occurrence→transaction/payment profile mismatch0. No inference of no duplicate partial repayment (missing logical command relation). 
- Additional aggregate checks: managed post→channel orphan0, payment allocation→payment/placement orphan0, consumer transaction→profile/account orphan0. DailyAnalyticsSyncRun 12 running (all unfinished), 165 partial_failed, 16 failed, 39 success. Batch delivery 5 PUBLISHED all with publishedAt, expired claims0; MutualPromotionWorkItem 15 COMPLETED, 1 FAILED, expired leases0. FinanceDataImportReceipt 2 IMPORT, 0 rolled back; this receipt schema has no pending status, so it does not prove that request-local interrupted imports never occurred.
- Existing operational retention is 90 days for finished terminal task rows only (OperationalHistoryRetentionService); current 50 terminal candidates, 8 RUNNING older than 90d excluded. Reconcile terminal state with durable ownership/effect evidence before retention, no arbitrary deletion.
- Large relations (pg_stat estimated rows; pg_total_relation_size including indexes/TOAST): ScheduledTaskRun 254,326 / 440,647,680 B; TelegramPostMetricSnapshot 1,055,787 / 408,231,936 B; TelegramPost 4,610 / 120,496,128 B; InviteLink 282 / 66,805,760 B; managed revision 15,216 / 45,015,040 B; managed post 4,978 / 17,235,968 B. Retention review especially stale RUNNING and metrics, preserve attribution windows and journals, no deletion yet.

**Standalone Finance API DB**: exact 2 bots, 0 profiles/accounts/transactions/subscriptions/payments, 7 webhook updates all ACCEPTED/processed. Cross-profile transaction/account and subscription/bot-profile joins mismatch0 (empty relation, not strong evidence). Schema includes unique mode/stripe event and profile/bot relations. 7 completed migrations, valid constraints. Consumer's Ultimate business rows in main schema above; do not migrate by assuming standalone is source of all Groshly ledger. Confirm actual route using authenticated browser and service topology before #08 migration.

DB limits: not full proof of all 561 FKs or all business duplicates, no unrestricted row scans, no per-user evidence, no production schema diff migration executed. Full orphan/semantic constraints across CRM billing/import/legacy and actual request authorization remain partial. Each tested join precise scope; cross-tenant mismatch0 doesn't establish that every API is correctly scoped.

## 6. CI investigation and local fixes

GitHub Actions run [47273637800](https://github.com/Matvey1347/Telegram-App/actions/runs/47273637800), actual latest jobs retrieved:
- architecture-checks 145360457789 strict check success, test:tooling failed `Cannot find module '.prisma/client/default'` during ai sync tests. Tool scripts import Prisma at module evaluation; clean install not generation, other API/web/finance jobs explicitly generate. Prisma config requires DATABASE_URL even without connect. Added local-loopback placeholder env in architecture job and `pnpm db:generate` before test:tooling. No database service/migration needed for generate. No AI sync execution or release guard changed.
- finance-checks 145360535156 Node20.19.0: `Promise.withResolvers is not a function` in current-mount verification test. Node locally v24.18.0 masked. Replace test-only deferred with standard Promise executor and reject closure; same assertions. No global Node upgrade.
- web-checks first attempt favicon failure documented in preceding audit, retry 145360453295 fully passed exact SHA (actual logs/steps from latest retry). Source DOM MutationObserver/head async updates; 5 focused repeats Node20 TZ Warsaw all passed. Observed intermittent test; root timing cause not proven and first-attempt exact stack unavailable in latest-attempt connector. No assertion change. Need CI full reruns / order tracing.
- shared/api/prisma jobs success on baseline; Finance web build skipped after Vitest error. No new hosted CI run (no push). Local tooling passed after allowing synthetic local server (sandbox first run EPERM), Node20 targeted Finance test passed. See validation section.

## 7. Cost and performance

Actual Railway trailing24h, 97 samples at 900s intervals, independent agent captured via read-only metrics:
 
| Service | CPU_USAGE avg / max | memory GB avg / max | RX / TX sample avg GB |
|---|---:|---:|---:|
| Nexeloq API | .065585 / .575648 | 1.395435 / 2.742741 | .053666 / .019127 |
| Finance API | .000021598 / .00156265 | .181258 / .350396 | 4.06495e-7 / 1.65474e-7 |

These are service metric summaries, not per-job cost/proof idle CPU. Sample granularity affects max (separate 60s query had Nexeloq CPU peak8.24, RAM peak2.62 GB); no sum inferred from network sample averages. Web telemetry not measured. Neon scale-to-zero impact estimated: each query can wake compute; no new idle scheduled work in hotfix; 30s reads only for failed pending refresh, constant per failed family not per channel; ongoing outage may keep retrying (necessary pending work) until recovery. Map holds bounded task keys, no new persisted records/retention, no new process/socket. Recovery uses existing resolver queries (reconcile at most one config read + five narrowly selected due lookups + conditional CAS per fresh attempt; no Telegram calls in refresh). CAS retry bounded; normal unchanged does not write. No per-channel timer/N+1 added.

Workload estimates, not forecasts: default full sync DAILY, metrics every2h, daily analytics and broadcast daily. Daily analytics overlaps metrics and broadcast; full sync may overlap both. 100 posts per recent window, missing age snapshots 100/request max10 extra calls per channel per metrics execution. Broadcast all graph point upserts even unchanged; actual six eligible channels retained 14,154 points, 11,968 distinct rows latestSyncedAt last24h (~1,995/channel, not physical writes). Using representative P=2000.

| Upper illustrative workload (all enabled/eligible) | 1 ws/2 channels | 1 ws/100 | 10 ws/1000 |
|---|---:|---:|---:|
| metrics adapters/day 12C + daily + optionally full | 26–28 | 1300–1400 | 13000–14000 |
| recent post observations at full cap | 2,800 | 140,000 | 1,400,000 |
| age-window extra adapter upper 120C (only meaningful due gaps) | 240 | 12,000 | 120,000 |
| broadcast sync min 2C, optionally full | 4–6 | 200–300 | 2000–3000 |
| broadcast writes at 2C*(P+1) | 8,004 | 400,200 | 4,002,000 |
| Lead history max pages (one initial import max1000/channel) | 2,000 | 100,000 | 1,000,000 |
| serial Autopilot per channel if 15.52m observed deficit replicated | 31m | 25.9h | 258.7h |

Real production config: one effective enabled workspace config per sync type (four sets with five configs each), autopilot one enabled due-driven global; workload actual depends grants/data. No claim all channels active or all graph values unchanged. Batch baseline queries and meaningful graph point upsert; reduce overlapping observation windows; preserve attribution consumers before retention. Existing snapshot retention/AI cost UNKNOWN can't be pruned casually. Source indicates some process-local reconnect risks, no measured storm; review socket counts and jobs at #17. No additional infrastructure.

## 8. Scope coverage (explicit)

| Module | Degree | Limits |
|---|---|---|
| Scheduler native incident | FULL FLOW VERIFIED (internal lifecycle + source, exact production warning, DB aggregate, local reproduction) | Remote identities not checked, no live fix |
| Native/LOCAL/BATCH, folder/direct VP, Ad checkout | SOURCE REVIEWED | no actual Telegram or authorized browser in current audit |
| Telegram transport/session | SOURCE REVIEWED | package use inspected, remote latency/connect not tested |
| Ad Sales integrity | SOURCE REVIEWED + production aggregates | prior exact balance checks, current source UI only |
| Network Dynamics | FULL FLOW VERIFIED (server SQL + production snapshot aggregate + UI contract) | not signed-in browser |
| Campaign/VP/channel/admissions/dashboard analytics | PARTIALLY REVIEWED | broader attribution and freshness not independently verified |
| AI Autopilot | SOURCE REVIEWED + exact production run/receipt aggregate | provider limits, generated content and retry not run |
| Lead Discovery history/analysis | SOURCE REVIEWED + DB queue count | no live collection, permission flow source only |
| Groshly consumer shared expense/debt/recurring | SOURCE REVIEWED | no live mutation, no complete refund/investment QA |
| Groshly auth/cache/assistant | SOURCE REVIEWED | actual PWA/mobile browser/Mini App PARTIALLY REVIEWED |
| Standalone Finance DB/API | PARTIALLY REVIEWED | distinct schema/catalog, not all billing/auth lifecycle |
| Nexeloq shared cache, modal drafts and emoji | SOURCE REVIEWED for core mechanisms | responsive/pull-to-refresh/device flows PARTIALLY REVIEWED |
| Internal Finance/payroll, support/partner/admin, CRM full inbox/outreach, all operations/permissions | PARTIALLY REVIEWED / NOT REVIEWED for untraced flows | no universal certification; future focused audit |
| Speech recognition, organic traffic and serverless conversion | NOT REVIEWED | roadmap retained, not implementation scope |
| CI | FULL FLOW VERIFIED for two blockers source + CI logs + local verification | hosted CI cannot rerun without change release; favicon cause unresolved |

## 9. Verification and handoff

Status of checks recorded in final verification table below. No code changes beyond scheduler/reconciliation wake and CI tests/workflow; no schema/prisma migrations, no runtime dependency change. All documents and findings are local. Existing post-release doc preserved. Before any release use normal ai:sync/release guards with separate authorization; **not run** now because production writes/push/deploy forbidden.

Manual QA (after separately approved candidate deployment; first local fake adapters):
1. Simulate DB TLS error after due occurrence advanced, inspect same key recovery and new persisted timestamp; concurrent earlier ad/VP deadline not displaced; clean idle no queries.
2. Restore after process restart, inspect due count and last complete/unknown outcome; no re-publishing unverified historical content. Verify claim owner, timestamp and remote exact identity on authorized read-only channel; no retry based on timeout.
3. Signed-in synthetic workspace browser: Ad Sale cash vs confirmed/scheduled/unallocated/ambiguous and sale allocation details. Stable exact cash/date/FX. Direct VP mixed historical/future edit with mock remote. Check reload and query invalidation. Groshly partial repayment and existing debt scenarios only in disposable DB.
4. Run hosted CI on approved release branch; both fixed jobs Node20 and favicon repeated whole-suite. No test skip or weakened assertion; no release guard bypass.
5. Monitor actual deployed SHA, scheduler logs, run counts, candidate progression and Railway/Neon before/after with bounded reads; no guarantees during outage.

Roadmap: [NEXT_IMPLEMENTATION_PLAN.md](NEXT_IMPLEMENTATION_PLAN.md), numbers unchanged; 02-hotfix ahead of №03 and №08 P0 partial debt slice earlier within finance work. Exact specifications/repro in machine registry. Production recovery beyond scheduler candidate and full authenticated UI are remaining risks, not completed work.

### Validation results (local unless specified)

| Gate | Result |
|---|---|
| Baseline Git remote main + Railway/Vercel production SHA | **PASSED** connector verified both APIs and both web deployment records; no new rollout |
| Read-only Neon integrity + Railway correlated logs | **PASSED** targeted aggregates, exact P0 warning and both DB catalogs; no full semantic integrity certification |
| New scheduler red tests before change | **FAILED as intended** (2 regressions, 23 existing tests passed): refresh lost, recovery timer overwritten |
| Final focused scheduler / wake / due predicate specs | **PASSED**, 3 suites / 42 tests (stateful persisted wake, timer isolation, CAS retry, active claim and repeated miss) |
| Disposable PostgreSQL 17, safe schema deploy | **PASSED**, migrations and deployed schema verification; loopback-only temporary cluster |
| Full API Jest (Node 20.19.0, explicit publication integration DB + synthetic transports) | **PASSED** 680 suites / 4,777 tests; 20 suites / 30 tests skipped (other optional DB flags intentionally absent). Includes required scheduler, due predicates, managed reconciliation, publication journal/real PG ownership, VP lifecycle, transport and deadline regressions. Subsequent two CAS cases/typed fixture changes rerun focused 42/42; production sources unchanged since full suite. |
| API typecheck | **PASSED** Node20 and final default runtime |
| API build | **PASSED** clean local default Node24 final build, webpack successful. Node20 build also exit 0 but emitted ForkTsChecker worker OOM during concurrent local tasks; independent Node20 tsc passed. Do not count that noisy build as clean CI validation. |
| Finance targeted and complete web Vitest, pinned Node20.19.0 | **PASSED** 83 files / 449 tests, including formerly failing current-mount test |
| Finance web typecheck/build | **PASSED** Node20; sandbox build stalled at compilation and was stopped, permitted local retry completed |
| Node20 db:generate + test:tooling | **PASSED** 44/44 Node tests + 1 Python test. Initial sandbox attempt 43/44 (loopback mock HTTP EPERM), retry via local loopback permission passed. |
| Favicon focused repeat | **PASSED** 5/5 runs Node20, TZ=Europe/Warsaw; historical first attempt failure cause unresolved |
| Scope lint | **PASSED delta** API six existing diagnostics on unchanged lines, 0 on changed lines; Finance changed-test ESLint passed, absolute API command nonzero due to those diagnostics. No broad legacy cleanup. |
| Architecture normal + final strict | **PASSED** 19/19, 2,557 production TS/TSX. Only new warning service 527 logical lines, <800 hard limit; unchanged policy/thresholds. |
| Turing Review | **PASSED scoped review**, no release blocker in candidate; explicitly remaining durable wake/ownership, no remote loss proof. |
| Graphify | **PASSED** AST update, existing large graph aggregated view; some SQL AST unavailable without tree_sitter_sql, actual schema/queries reviewed directly. No graph added to runtime. |
| Git diff + registry validation | **PASSED**, 22 unique IDs (4 P0, 12 P1, 6 P2; severities include clearly labeled risks), all required fields and affected file paths/dependencies validated. Pre-existing financial post-release doc untouched; task-generated tracked build artifacts restored to baseline. |
| Hosted CI on candidate / production UI / actual Telegram delivery / release guard execution | **NOT RUN** (no authorized deployment or production writes; signed-in UI not established). Existing baseline latest CI two jobs FAILED; do not claim candidate hosted green. |

**Cleanup:** disposable PostgreSQL stopped and removed (loopback port no response); sandbox-stalled Finance build stopped, retry completed; no task-owned dev servers or QA remote artifacts remain.

**FINAL STATUS: AUDIT COMPLETED WITH HOTFIX CANDIDATE** — scoped audit artifacts and local critical/CI fixes complete; broad module reviews have explicit partial/not-reviewed coverage, production deployment/reconciliation, authenticated UI and hosted gates are outstanding. No repair/replay/release performed.

# PROMPT №02.1 — release execution (2026-12-05 Warsaw)

User authorized only reviewed hotfix release, CI/CD and mandatory AI synchronization. No manual production data repair, Telegram replay or infrastructure changes. Initial read-only check 06:09:30 Warsaw: 9 ready UNVERIFIED, 229 ready MISSING, 11 historical RUNNING, NULL next and no lease/claim; last success Dec 4 11:18:07 unchanged. Two MISSING rows are imported TELEGRAM origin; automatic bounded no-match now retains them, explicit repair unchanged. This avoids local deletion as a side effect of restarting the lane on uncertain history. Existing normal lifecycle is otherwise retained.

Independent Turing review identified and verified two fixes beyond initial patch: pending/rejected schedule recompute retains earlier known publication wake (separate query/timer generations), shutdown prevents late due query dispatch. Coupled notifier now rearms each successful domain independently; up to four indexed config reads vs two on a coupled event, no clean-idle polling or per-channel timer. Backlog selection unchanged: ready up to 500 rows to find workspaces, 25 oldest per workspace, sequential per channel, 45s unverified/30m MISSING retry, 5m dependent repair, bounded no-progress backoff 5s to 15m. 238 rows imply at least ten batches if single workspace; not a completion forecast. Timeouts may leave ongoing transport work, fairness and durable fencing remain REL-003/004. Do not infer absence or blind resend. Retention is not cleanup of old backlog.

Candidate PR [#9](https://github.com/Matvey1347/Telegram-App/pull/9) — first `958d18bb` (11 scoped files), superseded by `5c2c5f18e35dd797d0da564cee3b1df8d30d0355` (test-only lint correction). Production triggers inspected: both Railway live sources main; Vercel production history main and non-main preview; no config changes. First PR CI showed architecture/tooling Node20 44/44, Finance Web 449/449, Web 2321/2321; final hosted run [47483349215](https://github.com/Matvey1347/Telegram-App/actions/runs/47483349215) required on exact final candidate tree. No push to main before all final gates.

Local gates: focused scheduler/identity 66 tests passed; final identity regression 19/19 after test-only typing; full API Node20 with disposable PostgreSQL schema + publication integration 680 suites/4785 tests (20 suites/30 skipped other optional flags). Separate real two-client PostgreSQL CAS checks: updated timestamp retry, concurrent live claim preserved, disabled config preserved. Loopback clusters stopped and removed. Tooling Node20 44 Node and Python test passed, Groshly Node20 83 files/449. Strict architecture passed 2557 files. Scoped lint baseline matched (identity test 16 preexisting diagnostics, same rule counts; changed scheduler diagnostics preexisting); no new lint debt. First release:check exit 0; exact final SHA gate rerunning. Hook configured .githooks. AI sync dry-run/execute/check considered=0, pending=0, failed=0, no records inserted. Turing PASS; Graphify updated. No schema changes. Local user financial post-release documentation and sensitive audit remain uncommitted, only sanitized technical note in candidate.

REL-011: see [technical handoff](REL-011_TECHNICAL_HANDOFF.md), not implemented.

Intermediate PR run 47482746336 all six jobs succeeded, including API. New lint-only candidate 5c2c5f18 reproduced two independent CI problems in 47483349215: API tsc exit134, V8 GC at ~2046MB with heap OOM (no TS diagnostic), and Web favicon test exact URI mismatch after title already changed. No arbitrary retry: API typecheck step now has NODE_OPTIONS=--max-old-space-size=4096 only; Web async assertions now observe title and favicon in the same existing waitFor (five analogous test paths; unchanged expected values/timeout). Runtime code unchanged. Targeted Node20 favicon 19/19. Independent Turing PASS. Candidate `3270f7ad994f4287f66b3d98d904e96101b77193`; final hosted run [47484087341](https://github.com/Matvey1347/Telegram-App/actions/runs/47484087341), new exact release gate required.

## First release and continuation finding

Final candidate 3270f7ad hosted CI [47484087341](https://github.com/Matvey1347/Telegram-App/actions/runs/47484087341) succeeded all six jobs; exact candidate tree equals PR merge tree, release:check exit 0; normal fast-forward main via retained pre-push guard. Production Nexeloq API deployment `1c2affce-ed61-4996-9d76-15ee211ec555` SUCCESS 20:46:32 Warsaw; prior `934079e9-7124-46e9-b470-1ccc8f230240` removed; both Vercel targets READY Nexeloq `dpl_DLTccW7U2qn36Y6V8WnHt9bt4HVk`, Finance Web `dpl_6JprnPZQHDLnS4PcSmsThy4LiqgN`. Finance API `bea8c27d-f121-48d2-b3fa-838324c3aec3` SKIPPED watch patterns, baseline `c6c5851c-61f7-42d1-9816-05541f08256f` stays SUCCESS on prior SHA. All four read-only public health probes 200; successful Nest startup log, no observed TLS/refresh/FloodWait messages in bounded new-deployment logs. Before push 20:41:59 Warsaw source still baseline: last success 16:17:19 Warsaw (old runtime had partially resumed during long CI interval), 36 UNVERIFIED + 229 MISSING, next 20:52:17 Warsaw, no active claim/lease. Do not attribute old-version runs to release.

Post-deploy read-only at 20:52:54 Warsaw: four new SUCCESS reconciliation runs (first 20:47:38, latest finished 20:51:15 Warsaw), aggregate checked100, verified0, missing100; 100 scheduled MISSING timestamps advanced; 129 ready MISSING, 36 UNVERIFIED still ready, no new RUNNING/FAILED, no active claim/lease. LOCAL due task 2 SUCCESS but no sends, no ad/VP due observed, zero updated send journal rows. At 21:04 and 21:40 Warsaw: still only four runs, wake remained nonnull but moved forward by 15min repeatedly; all 229 MISSING eventually ready again; 36 UNVERIFIED untouched. 11 LOCAL lane SUCCESS, zero observed actual confirmation. No evidence duplicate send or blocked revenue-critical operation; NOT OBSERVED for actual advertising/VP and LOCAL delivery. Do not call stable recovery.

Additional production-confirmed direct continuation blocker: exact ready predicate's earliest raw readiness = 01 Dec 23:26:41.572 UTC, count of matching terminal ScheduledTaskRun.scheduledFor = 1. Existing runner skips a terminal occurrence and advances; notification refreshing a due family with unchanged overdue raw can restore that same date, yielding no new execution, and attempted refresh pushes no-progress backoff forward. Correlated config updated at 20:38:08 UTC next 20:53:08 UTC shortly after LOCAL lane run ended; source explains recurring postponement, not fully proven causal attribution of every event. Narrow second candidate `32d9fcbd`: fresh occurrence identity for newly overdue reconciliation raw and fixed retry across same-raw notifications (5s–15m unchanged cap); priority UNVERIFIED before MISSING within same bounded 25 using actual PG enum order. Existing explicit review ordering, remote call count/batch and critical lanes unchanged. Representative bounded EXPLAIN estimated cost 256.74 and Limit. No additional per-batch reads. Turing PASS; focused 68/68, strict architecture, lint delta no added diagnostics. Full PG and exact hosted CI/release gate in progress. Additional release justified by observed continuity blocker; do not roll back to independently confirmed previous defect without concrete regression evidence.

## Final follow-up release and production verification

- Previous hotfix SHA 3270f7ad; final SHA `32d9fcbdaee72c4dda672668e9ba16b00ec28235`. PR [#10](https://github.com/Matvey1347/Telegram-App/pull/10), hosted [47567093240](https://github.com/Matvey1347/Telegram-App/actions/runs/47567093240): all six required jobs SUCCESS, tested PR merge tree equals exact local candidate; normal fast-forward main, pre-push guard intact. AI dry/execute considered=0, pending=0, failed=0, inserted=0. Local Node20 release:check exit0 after initial local Node24 Jest SIGSEGV (not assertion error); Node20 build had checker heap diagnostic but exit0, independent clean default-runtime API build passed, Node20 typecheck and hosted build passed. Full API Node20 isolated PostgreSQL 680 suites/4787 passed, 20 suites/30 optional skipped. Focused68, lint no new diagnostics, strict architecture, graph update, Turing PASS.
- Final Railway Nexeloq API `65635da8-1ec3-482c-9dbe-fd6ea626e1b9` SUCCESS 21:56:42 Warsaw, startup logged 21:56:44. Rollback available to 3270f7ad prior deployment (which still has occurrence reuse defect); no rollback. Vercel Nexeloq `dpl_9djpa7orcEpZAYPFTQAAeCZcUfc5` READY and Finance Web `dpl_6ksVYb7HPJgLiXVhjGRMW9934eQF` READY at exact final SHA. Finance API `de881c50-953e-4955-aabe-2a532317f0ea` SKIPPED watch patterns; actual active baseline deployment `c6c5851c-61f7-42d1-9816-05541f08256f` SUCCESS. All 4 public health probes HTTP200 again (Nexeloq API 0.378s, web 3.305s, Finance API 2.362s, web1.354s, single measurements not p95).
- Production migration history unchanged 438/7 and unfinished0/0; no schema migration added or manual repair. Two imported MISSING retained.

| Observation (Warsaw Dec 5) | Ready UNVERIFIED | Ready MISSING | next wake (Warsaw) | New success / checked / verified / missing | Claim / lease |
|---|---:|---:|---|---|---|
| 06:09 baseline | 9 | 229 | NULL | none since previous day | 0/0 |
| 20:41 before first release | 36 | 229 | 20:52:17 | baseline last success 16:17 | 0/0 |
| 20:52 first release | 36 | 129 | 21:03:12 | 4 / 100 / 0 / 100 | 0/0 |
| 21:52 before follow-up | 36 | 229 | 22:03:16 | same 4 / 100 / 0 / 100 | 0/0 |
| 22:02 follow-up | 36 | 204 | 21:56:35 (claimed) | initial RUNNING, no completion yet | 1/1 |
| 22:08 follow-up | 0 | 140 | 22:08:17 (claimed) | 3 / 75 / 32 / 43 | 1/1 |
| 22:11 follow-up | 0 | 90 | 22:11:36 (claimed) | 6 / 150 / 32 / 118 | 1/1 |
| **22:14:01 follow-up** | **0** | **65** | **22:14:35** | **7 / 175 / 32 / 143** | **0/0** |

Latest successful completion 22:11:54.597 Warsaw; final active claims and leases zero, new RUNNING zero, new FAILED reconciliation zero, historical RUNNING11 unchanged. 201 distinct records have timestamp after deployment transition (includes admitted claims or other status changes; not equivalent to 175 reported checks), 32 VERIFIED/PUBLISHED with stored remote message IDs, 169 MISSING timestamps incl one failed. 4 previously UNVERIFIED now MISSING (36 initial -> 32 confirmed, 4 not proven); total MISSING233, ready65, backoff others; no assertion all old Telegram posts absent. First early RUNNING persisted in samples for several minutes before later new SUCCESS; don't ascribe exact completion to early run or claim fencing solved. Follow-up observation ~17min, multiple successful occurrences and lease release across samples; not a guarantee of long-term continuous operation.

Publication safety: follow-up LOCAL scheduler run 3 SUCCESS, one FAILED authentication-related (21:03:24–21:03:45 UTC), two auth-related wake warnings at 21:03:49 UTC; later scheduler and reconciliation runs continued. Zero actual LOCAL PUBLISHED with IDs in observed window, no updated send journal rows, zero duplicate journal key group; no due ad placements or VP publish runs observed. Actual delivery smoke LOCAL/Ads/VP = NOT OBSERVED; independent LOCAL task lifecycle demonstrated but auth failure remains warning. No proof of duplicate remote operation or absence of all future faults. No new FloodWait/TLS/renewal failure messages in bounded deploy log response (87 rows); nine startup stderr severity error rows before initial execution unclassified, later auth warnings noted. No production Telegram sends or manual data mutation.

Runtime: pre-release 1h/60s Railway 61 samples CPU_USAGE avg/max .15213/3.59177, RAM avg/max 2.65727/2.68695 GB. Final 1h/60s 61 samples mixed old/new (not an isolated post-deploy hour): CPU .08164/.83075, RAM .70688/1.58910 GB, current .72863 GB; network RX/TX sample means .005668/.001288 GB (not totals). No evidence of uncontrolled burst in sampled values, no p95 query latency or precise external API call counts measured. Existing per-workspace 25, max500 workspace discovery, 45s/30m/5m retry windows and no-progress cap remain, no idle poll. Relative historical MISSING fairness under sustained fresh load and whole execution lease fencing remain prompts №03/04.

**Final status №02.1: DEPLOYED WITH WARNINGS**. Actual reconciliation recovery repeatedly observed, fresh UNVERIFIED cleared, verified identities persisted. REL-001 production recovery verified, REL-023 continuation corrected/verified in observation, REL-002 local real PG verified and deployed (no distributed completeness claim). REL-003 remains open. Actual ad/VP/LOCAL delivery, authorization-related LOCAL failure diagnosis, and longer horizon monitoring remain open. No rollback required based on sampled evidence, prior release has independent confirmed defect. No further deployments or PROMPT №03 implementation. Local task-owned PostgreSQL clusters stopped/removed; no QA servers or real publications created. User's prior document preserved; sensitive audit remains local.

# №03L — Scheduler Fencing Foundation

Дата: 2026-12-06 (Europe/Warsaw). Независимый кандидат, не production release. Общий №03: IMPLEMENTING / NOT_READY; STOPPED_BY_USER.

## 1. Implementation / release isolation

- Production main REL-011: b65973fa757a9ddbb6a8c5d2089144c293865828.
- Незавершённая ветка codex/durable-operation-fencing-20261206: a08db85d2aac17d3e178550650f678503b3ae227; код и история сохранены, документы 02.3 и 03K сохранены.
- Source №03A: d6f9791a3bb397bb1cd8c009d280d371ab311814 — Fence scheduler result writes by the active attempt lease. Cherry-pick 77c47459, ровно пять файлов, без повторной реализации.
- Отдельный worktree: /private/tmp/telegram-03l-scheduler-fencing; branch codex/03l-scheduler-fencing-foundation.
- CRM fixes: 816fa52093b49595277f57a48dc001f773d52673; окончательный candidate 06f64db22c997012130ac2192984719a1fda0a5c.
- Diff: 10 files, +1399/-316; 5 production, 5 tests. Миграции: 0; Prisma schema unchanged. Нет 03B–03J-E, workers, feature flags, frontend, financial model, dependencies, deployment config.
- Draft PR [#12](https://github.com/Matvey1347/Telegram-App/pull/12), [Hosted CI 47691233260](https://github.com/Matvey1347/Telegram-App/actions/runs/47691233260). Merge и production rollout не выполнялись.

| Файл (от apps/api/src/domains/) | Изменение |
| --- | --- |
| operations/scheduled-tasks/scheduled-task-lock.service.ts | 03A lease ownership и DB-clock |
| operations/scheduled-tasks/scheduled-task-runner.service.ts | 03A UUID, fenced completion, recovery, heartbeat |
| operations/scheduled-tasks/scheduled-task-lock.service.spec.ts | 03A unit |
| operations/scheduled-tasks/scheduled-task-runner.service.spec.ts | 03A unit |
| operations/scheduled-tasks/scheduled-task-runner.postgres.integration.spec.ts | 03A real PG |
| telegram/telegram-crm/telegram-crm-runtime-lease.service.ts | generation-scoped owner, coalesced acquire, fail-closed renewal/release |
| telegram/telegram-crm/telegram-crm-runtime-lease.service.spec.ts | CRM lease regression |
| telegram/telegram-crm/telegram-crm-runtime-manager.service.ts | generation checks, drain tracked opening/closing transports |
| telegram/telegram-crm/telegram-crm-runtime-manager.service.spec.ts | CRM transport/teardown regressions |
| telegram/telegram-crm/telegram-crm-runtime.policy.ts | per-generation owner UUID |

## 2. Scheduler fencing

Grace mapped real scheduler callers using Graphify and source. New acquisition is atomic; each attempt has distinct UUID; DB ownership time is PostgreSQL clock, not host wall clock. Renew and completion test expiry/owner after acquisition of row locks. Lock order: lease → config → run (clock after required locks); existing normal writers do not acquire these in reverse order. Transaction rolls back run result if occurrence advancement loses CAS. Old owner cannot complete, notify, renew expired lease, or delete successor's lock. Terminal persisted occurrence recovery performs advancement without execute. Heartbeat coalesced, only while active. Due-driven eligibility, scheduler wake, deadline lane, CAS and wake recovery are unmodified; no new polling or timers. This fences scheduler metadata only: an already sent Telegram RPC may have its own external effect, irrespective of rejection of metadata writes. REL-003/REL-006 are NOT closed.

Real disposable PostgreSQL: independent clients, concurrent acquisition, skewed host time, actual expiry while waiting for row lock, same-process and separate-process takeover, stale scheduled/manual result, stale release, expiry and stale renew, atomic rollback and terminal recovery. Existing deadline cases exercise failed due queries, stalled maintenance, future publication wake, LOCAL exclusion, exact wake, cadence CAS and no unchanged writes.

## 3. CRM compatibility / verified release blockers

Initial red tests reproduced three failures (3 failed / 3 passed) involving stable-owner generation races, concurrent acquire and late renewal. Minimal fix: coalesce acquire; per-acquisition UUID; release during acquire invalidates that generation; disregard late renew, serialize heartbeat for current acquisition, fail closed on DB error or unresolved prior renewal at next existing heartbeat tick, no release while ambiguous live request is pending. No new timer. TTL 90 seconds, renewal interval 30 seconds, key telegram-crm-runtime unchanged.

Transport manager review reproduced close/release before a previously started close settled and stale empty close masking a replacement transport. Exact pre-fix probes were red. Fixes track pending opening handle across folder-marker await, recheck generation after awaits, fence start/reconcile after shutdown/loss; drain actual closure promises even after connections removed from registries, fail closed if close failed, avoid stale empty close shadowing replacement. Final probes: releaseBeforeExistingCloseSettled=false (close-start, close-end, released); replacementCloseMissed=false (close:old, close:replacement). Scope expanded only for these observed integration blockers, not unrelated CRM changes.

Tests: first ownership, second owner denied, active and expired renewal, DB rejection/loss, closure, release, late renewal after release/reacquire, overlapping timer, pending opening/close, shutdown safety and isolated process handoff. Controlled transport demonstrates local lifecycle, not a proof of synchronous closure of live Telegram sockets under arbitrary process freeze or network failure. Exclusive physical StringSession ownership at deployment must be ensured by actual process stop before successor starts.

## 4. Knuth: measured runtime cost

Actual baseline/candidate PrismaPg calls captured using real PG server log_statement=all in isolated databases. Data statements exclude BEGIN/COMMIT; total counts include transaction control; these are server command counts, not measured physical network packet counts.

| Operation | Before data/total | After data/total |
| --- | ---: | ---: |
| Fresh acquisition | 1/1 | 1/1 |
| Conflict acquisition | 2/4 | 1/1 |
| Valid CRM renewal | 1/3 | 3/5 |
| Wrong owner renewal (candidate) | — | 1/3 |
| Expired renewal (candidate) | — | 2/4 |
| Release | 1/1 | 1/1 |
| Active scheduled heartbeat | 2/6 | 5/7 |
| Active manual heartbeat | 1/3 | 3/5 |

Renewal adds two data statements / two total server commands (transaction-control count unchanged) per 30s tick: 2880 ticks/day × 2 = 5760 additional commands/day per continuously held runtime (0.067/sec average). Fresh acquire/release cost unchanged; conflicting acquire cheaper. Transaction critical section locks row then samples DB clock then updates. Real row-lock contention rejected after expiry/change of owner; naive one UPDATE can sample before lock and incorrectly extend an expired lease. Experimental materialized lock-clock CTE merits separate validation, not this release. No app-clock regression.

Active timer count unchanged: existing CRM 30s heartbeat on held ownership, existing scheduled heartbeat only during execution (60s); no new idle timer/polling, empty scheduler retains same due-driver query/wake behavior. No new writes of unchanged state, retention, N+1 or per-channel loops; same shared lease at 2/100/1000 channels. No new telemetry services. Actual Railway CPU/RAM/network, physical round-trip latency, Neon consumption/sleep cost not benchmarked; existing continuously held CRM lease already wakes DB at 30s, so candidate does not introduce a wake cadence. No production workload or cost claim.

## 5. Rolling compatibility and explicit outage runbook

Actual two OS-process harness, disposable real PostgreSQL, baseline REL-011 and exact final candidate implementations; repeated on 06f64db2:
- OLD/NEW: late OLD result overwrote successor metadata. **INCOMPATIBLE**; not PASS for concurrent deployment.
- NEW/NEW: late result rejected, no stale notification/release, successor completed.
- OLD forced exit: waited for actual process exit, then modeled remaining lease expiry only in fixture; NEW recovered once. Natural expiry under lock also proven independently in PG test.
- CRM OLD/NEW: second acquisition denied; controlled old transport closed, process exited, then successor acquired and opened. Actual provider live disconnect not tested.
- Existing shutdown clears future scheduler wakes but is not a proof that detached in-flight/manual RPC fully drained; termination must be verified. Neither native Telegram scheduling nor accepted LOCAL deadlines may be moved to accommodate deployment.

Actual Railway metadata: API service source main, one current replica; API watch path includes apps/api. Archive overlap=0/draining=10/replicas=1 is not proof of live settings or old exit; live metadata did not expose explicit overlap/draining values. No such override variable names observed. Provider docs establish default lifecycle is new active before old SIGTERM even with zero overlap ([teardown](https://docs.railway.com/deployments/deployment-teardown)); supported [remove deployment / deploy latest commit](https://docs.railway.com/deployments/deployment-actions) can stop deployment without deleting service. Vercel [Git branch](https://vercel.com/docs/git) uses preview for candidate branch; actual preview target null. Finance API watch scope may skip API-only diff; web code unchanged, production main can trigger rebuilds.

Future runbook — **not executed, requires separate explicit authorization for release and bounded outage**:
1. Confirm exact candidate tree and CI/gates, production SHA, target service, no competing deployments, capture prior deployment IDs and health/metrics. Ensure ingress/admissions quiescent in supported maintenance window, and no ongoing or uncertain business/remote execution. Read-only check pending LOCAL ad/VP deadlines, native confirmations and unresolved effects; allow worst-case merge/build/start + scheduler remaining lease TTL (up to 10min), CRM TTL (90s), rollback margin. No delay/cancellation of accepted deadlines. If a safe gap/cessation of new admissions cannot be proven, abort/defer.
2. Wait for in-flight scheduler/manual work and pending remote outcomes to settle/reconcile, no blind retry. Remove active Nexeloq API **deployment**, not service; verify actual old process terminated, status REMOVED and no active replicas/writers. Default rolling restart/zero overlap is not sufficient. Do not delete RUNNING rows or force-release leases, do not change settings/flags.
3. Only after actual old process exit, authorize merge of exact tested candidate tree. Main may trigger deployment. If no auto deployment, use supported Deploy Latest Commit once. Verify new deployed commit/tree, no other instance. Let persisted leases expire/recover naturally. No maintenance polling job.
4. Verify health, startup/shutdown logs, expected scheduler wake, ownership/expiry and claim/run/occurrence consistency via read-only DB checks, no old writer and CRM single owner. Monitor nearest accepted deadline; run live Telegram QA only in separately authorized test channel with unique fixture/recorded IDs and normal cleanup/verification. Compare actual baseline CPU/RAM/network if needed. Do not claim guaranteed delivery during outage.
5. Abort on unclear admission quiescence, insufficient safe publication gap, uncertain RPC, actual old process not proven stopped, unexpected deployment, ownership mismatch, missing health or regression. Rollback also stop-before-start: old code remains unfenced, so first prove new process terminated; reconcile effects and allow natural expiry. Restore prior deployment only with safe deadline gap and explicit authorization. No automatic rollback overlap.

At candidate prep end production remains b65973fa: Railway Nexeloq API SUCCESS 21b352d8-6d0c-4648-9624-b1e0c1064681; Finance API SUCCESS f9f3c573-4ab6-470a-8cfc-e0377f9b4c10. Vercel production READY Nexeloq dpl_8Gwrb6oghDceDC7LkKP1o1VNLKqC and Finance dpl_8vCrTPUEi8WfYPx5b5Jbg2TaMwLX on b65973fa. Candidate Nexeloq preview READY, Finance preview CANCELED; neither production target. No production settings/flags changed.

## 6. Publication / test evidence

PASSED:
- Initial focused 5 suites / 49 tests; final focused PG scheduler + CRM 3 suites / 38 tests (repetitions not summed).
- Publication matrix: 95 suites / 745 tests, 0 skipped, real PG runner and journal. Six independent batches: 126, 152, 114, 169, 129, 55. Covers ad/VP independent of analytics, stalled maintenance, pending native confirmation vs LOCAL, channel failure isolation, due/recovery/wake, rejected claim/no repeat, LOCAL ownership, restart, lost ACK/no blind resend, Direct/Folder VP, managed journals/batches, ad checkout and notification. Existing publication lanes unchanged; final CRM-only fixes rechecked in focused regressions and full final API.
- Disposable PG17 baseline migration, generate, validate, empty schema diff; separately configured ad_sales_qa_03l payment integration 1/1 passed.
- Final Node 20.19.0 release:check exit 0: AI sync check, architecture, generate, API typecheck, full API 682 passed suites / 4853 passed tests, webpack compiled successfully. Separate strict architecture PASS, changed-line ESLint 0 new / 12 legacy diagnostics, git diff check PASS, Graphify update PASS.
- AI guard installed. Final AI sync dry-run / execute / check exit 0, pending 0, inserted 0, no expense dataset change. No local API launched against production.

FAILED / expected / resolved or bounded:
- Mixed OLD/NEW overlap fails safety (release condition, not a green rolling test).
- Initial CRM red assertions and independent transport probes fixed; final rechecks passed.
- Preliminary non-final release gate: ad-sales opt-in DB safety guard rejected incorrectly named isolated DB, then Node24 Jest SIGSEGV. Correct isolated DB test passed; exact candidate on project Node20 passed full release gate.
- Repository-wide API ESLint legacy debt report failed (allowed informational by unmodified release gate); changed lines clean.
- Local Nest webpack compiled and returned 0 but secondary ForkTsChecker process aborted from memory pressure; independent full API typecheck passed. Hosted API build is separate evidence, not inferred.

SKIPPED: full local API 21 opt-in suites / 42 tests; not labelled pass. Explicit scheduler/publication/ad sales PG tests run separately as above, other unrelated optional PG cases not claimed. Finance web candidate preview canceled (no production change).

NOT_RUN: live Telegram production QA, real Railway deployment/drain, production DB writes for integration tests, production flags, runtime cost benchmark. No broad new №03 functionality or frontend changes; no manual browser regression required for metadata-only candidate. Future production release gates remain separate.

## 7. Independent review

Grace Explorer: read-only targeted call graph and runtime paths, lock order, due/CAS/wake behavior and publication isolation PASS. Knuth Performance: real PG measurements, post-lock expiry proof, no timer or channel scaling addition. Parnas Structure: strict architecture PASS final candidate, no baseline/threshold changes. Turing Review: final exact SHA 06f64db2 PASS / no remaining scoped P0 or P1; prior red transport findings resolved with actual manager probes. Controlled rollout required, default mixed-version rollout prohibited. No claim of effect-level fencing.

Verification processes: disposable PostgreSQL cluster stopped and status confirmed; temporary candidate .env symlink unlinked (original file preserved); no local API/web dev server started. Candidate worktree clean.

## 8. Final release status

**READY_FOR_RELEASE — only for an explicitly authorized controlled stop-before-start release, not default rolling.** Hosted CI run 47691233260, attempt 1, exact head 06f64db22c997012130ac2192984719a1fda0a5c, completed SUCCESS (6/6 jobs: finance-checks, prisma-baseline, shared-checks, api-checks, web-checks, architecture-checks). Hosted API typecheck, Jest with Finance debt PG opt-in, build, deployment tests and Railway build checks SUCCESS. Local final release:check exit 0. Draft PR #12 verified open, draft=true, merged=false, exact base and head, 10 files. Supported stop-before-start procedure demonstrated in disposable processes and documented provider action; actual production maintenance window, admission quiescence, deadlines and termination evidence remain mandatory execution-time prerequisites. If any prerequisite cannot be established, stop the future release (RELEASE_BLOCKED). No production release authorized or performed.

General №03 remains IMPLEMENTING / NOT_READY; 78 original requirement IDs (5 VERIFIED_LOCAL / 60 IMPLEMENTING / 13 PENDING) preserved. This isolated candidate does not close REL-003 or REL-006. STOPPED_BY_USER; no subsequent slice, main merge or production deployment without new instruction.

# №03I-B-A — DB-clock history worker and live account guard

Основание `c8528a73`. Локальный срез R-03-059; не закрывает №03.

- Claim, renewal, bounded deferral and settlement now serialize on the exact job row, then obtain PostgreSQL clock_timestamp. Application time is used only to schedule a relative local timer. A live loser defers until persisted lease expiry; expired read-only work is eligible for controlled recovery without cursor advance. Exact-token CAS prevents an old owner overwriting a successor.
- Temporary admission/read/settlement database failures retry known work only using existing one-timer queue, with 15s-to-5min capped backoff. Retryable inner Prisma/SQL failures reconcile possible committed progress before releasing exact claim; no false terminal FAILED. Explicit wake clears stale timer. No idle polling.
- Shutdown guards after both renewal and transport resolution prevent a new RPC after stop; unused claim released, uncertain already-dispatched page retains lease. Deferred timer cannot restart after shutdown.
- CRM live Lead handle must match current persisted Telegram identity and encrypted session/API credential tuple, not only current account eligibility; no session/credential output.
- Turing initial P1 missing retry after transient DB failure; then shutdown-await race and inner failed renewal; all fixed, repeat independent local PASS.

## Evidence

- **81 focused tests in 5 suites**, including six real PostgreSQL cases; actual two-worker automatic deferred takeover without second wake, delayed old effect rejected; fake timers prove transient admission and P2028 renewal recovery, no idle reads, and blocked transport shutdown; CRM identity/session rotation rejection.
- Full API final gate across all 732 listed suites in nine fresh Jest processes: **687 suites / 4952 passing**, 45 suites / 222 tests skipped (opt-in). Two earlier single-process attempts exited 139 without test assertions; batching avoids local process crash. API typecheck, production package, strict architecture, Graphify update, diff check. Web unchanged by this backend slice.
- Runtime: no new process/cron/heartbeat. Per admitted page, short indexed job lock/clock in claim/renew/final settlement, no job lock during network. 100 sources × 20 pages ≈2000 short renewal transactions; at most two in-process jobs at once; on an actual database outage only known work retries with exponential cap. Production Railway/Neon metrics and real rolling teardown still untested.
- Next №03I-B-B: immutable source/account binding across pages/resume; handle rolling old worker compatibility explicitly. Broader Lead AI opt-in gate, command receipt/reload, actual mounted panel and production QA remain open. REL-011 PR #11 unchanged.

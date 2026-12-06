# №03H-B-B — durable broadcast statistics-only synchronization

Локальный срез R-03-057 и R-03-056, основание `97dcac40`. Не завершает №03.

## Реализация

- Additive migration 20261206174000: immutable PUBLIC_INFO/BROADCAST_STATS operation section and matching target FK. Separate indexed statsDueAt lane; old public-info worker cannot claim or wake stats work. Legacy PUBLIC_INFO request hash and receipt replay retained; operation UUID reuse with a different section conflicts. Legacy cancellation is tolerated, while new cancellation clears both due fields.
- Frozen manifest, exact actor/workspace/channel/account identity, database-clock lease, section-specific claim/settlement, bounded retries, persisted account cooldown and attempt refund. A known FloodWait uses its duration; explicit wait with no duration uses a conservative five-minute operational cooldown, not fabricated Telegram evidence. No public-info preflight or invite join in stats path.
- Stats observation and checkpoint commit atomically with graph points, actual snapshot result and points count. Definitive unavailable is FAILED, partial graph result PARTIAL, permitted alternate source fallback does not persist an intermediate failure. Accepted effect invalidates actor/workspace response cache after commit, UI fresh-read invalidation bypasses another replica's stale response cache.
- Workspace stats-only selection admits a 202 receipt with section-specific local history; public-only storage key remains compatible. Mixed selection and per-channel UI are still legacy, deliberately not promoted to durable execution without their own effect proofs.

## Проверки

- Isolated PostgreSQL 17: 316 migrations; publication/sync regression gate 175 suites / **1424 passed**, 2 skipped. Focused final store/worker rerun: 2 suites / 28 passed. Includes actual old due predicate, legacy cancellation/replay, section conflict/FK, takeover, source fallback, retry, partial, cancel, FloodWait and actor scoped cache.
- Full API 687 suites / **4946 passed**, 216 opt-in skipped; full web 476 suites / **2403 passed**. API/web/shared typecheck, i18n, strict architecture, API and web production builds, diff check. Existing whole-file lint baseline unchanged.
- Independent Turing review identified P1 stale backend response cache; corrected with actual actor-scoped cache test and fresh UI reads. Repeat review: local PASS, no concrete P0/P1.
- Runtime: existing worker only; no idle loop added, indexed lane heads and earliest due wake; shared active-operation cap. For 100 selected channels, 100 target receipts and bounded per-channel work, not a per-channel timer, and no duplicate audience capture. Existing graph/receipt retention, Neon sleep and Railway CPU/RAM/network production baseline still require verification.
- Manual QA pending on deployed SHA: stats-only lost 202 / reload / history, workspace and actor switch, partial graph result, cancellation, FloodWait account sibling and old-worker drain. Old public workers cannot take stats targets but old HTTP/UI replicas are not declared compatible with new admission and older direct stats writers must drain. Real Railway rolling teardown and live Telegram test not performed. No production operations, REL-011 PR #11 unchanged.

Next: №03I-A, R-03-059 Lead Discovery history. Independent Grace audit found non-atomic material/offset writes, host-clock leases, unpinned source binding, unsafe repeated start after completion and a history panel not mounted in the real UI. Preserve existing runtime, fix atomic page checkpoint first; admission/reload and rolling transition remain separately gated.

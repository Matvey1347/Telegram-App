# №03J-A — Ad Sales local placement edit fence

Local R-03-050 foundation; full edit workflow remains open.

- Canonical local placement mutation now pins exact scope, captured version and lifecycle/business snapshot (including managed/Telegram post identity, status, booked/published/deleted instants, product and financial fields). Version monotonically advances even within the same millisecond using the shared edit version helper. Same-timestamp publication projection or old writer no longer passes a version-only CAS.
- For an existing linked managed post, local edit checks exact post status/schedule under the same placement-first NOWAIT + post SHARE lock order as native publication, using canonical conflict recognition (including adapter SQLSTATE 55P03). No remote work under the lock. Publication owns the deadline; competing edit fails promptly.
- Existing serializable financial allocation/currency guard remains. Pure status-only MISSED without client version retains idempotent behavior; combined MISSED/metadata cannot bypass CAS. Generic PATCH cannot change managedPostId/telegramPostId; harmless equal echoes omitted. Dedicated attachment/detachment is the only remaining link mutation path and needs its own atomic proof.
- Two independent reviews found and fixed lifecycle/same-version, combined MISSED and generic-link P1s. Repeat local PASS. **Remote reschedule deliberately excluded**: native cancel+replace and in-place remote edits require dedicated journal/receipt proof; do not enable blind replay.

## Evidence

- Focused 3 suites / 102 tests, including two real Ad Sales payment/concurrency cases in explicitly named localhost scratch database ad_sales_qa_03ja: two stale local edits, same-timestamp publication, combined MISSED, post-only schedule transition, active post lock NOWAIT and link-rebinding rejection. Existing payment/schedule race remains green.
- Publication/sync regression with both isolated PG envs: **176 suites / 1429 passed**, zero skipped; six fresh Jest batches. Full default API 688 suites / 4959 passing, 46 opt-in suites/237 tests skipped, all listed suites batched. API typecheck/build, strict architecture, changed-line ESLint zero, diff check and Graphify update.
- Runtime: no new timer/worker or schema. One exact local write; linked post uses short indexed locks, no network; 100 unrelated channels do not trigger work. No production metrics or operations; REL-011 PR #11 unchanged.

Next: durable edit command subset with atomic local effect/receipt and dedicated attach/create/draft checkpoints; audit native reschedule separately R-03-054. The old multi-step SSE edit workflow remains incomplete, not declared verified. User-visible manual QA: stale edit conflict/reload, publication still delivers at original booked time, dedicated links only, exact receipt recovery in future slice.

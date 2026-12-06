# №03I local UI foundation — Lead history panel and scope

The previously orphaned LeadHistoryPanel is mounted in the actual Sources table as one on-demand modal. Viewers may inspect, actions require current manage/analyze/active binding capabilities (pause separately manage). 100 source rows trigger zero history GETs before opening, one selected-source GET afterwards; closing unmounts. No new polling.

Independent Turing reviews found actor-bound HTTP scope and cached stale authorization after rejected /auth/me refresh. Both fixed: actor+workspace query/mutation keys, expectedScope guards at real Axios adapter including delayed confirmation, pre/post response and invalidation checks, scoped route remount, exact me+shell identity, fail-closed auth/config errors. Tests exercise actor/workspace switches, stale ack, rejected auth/config and retry. Repeat local PASS.

Web full gate 478 suites / 2418 tests before final two focused route error regressions; final route 20/20, web typecheck, touched-file ESLint, production build (before the final error branch), diff check pass. Full lint retains existing 50 errors/111 warnings unrelated to modified files. Re-run integrated web gate with command receipt UI.

**Not independently releasable**: stable generation/command receipt and lost response recovery are required before exposing start/repeat actions in production. Server-projected action eligibility still planned. No production work, REL-011 PR #11 unchanged.

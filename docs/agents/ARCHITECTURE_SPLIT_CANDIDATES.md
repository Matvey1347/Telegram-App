# Split candidates (task 76, step 1)

Generated 2026-12-15 by `node tools/agents/rank-split-candidates.mjs 22`
(run `node tools/agents/graph.mjs seed` first). 146 files are over the
500-line warning limit, none over the 800 hard limit.

## Method

- **score** = commits touching the file in 90 days x lines x dependents (exact product from the task).
  Dependents come from `graphify-out/graph.json`: distinct other files with an
  import, re-export, dynamic import, call, reference, inherit or implement edge
  into any node of the file.
- **tokens** = tokens agents spent on `Read` of the file: sum of Read results in
  Claude transcripts of this repo's worktrees, last 90 days, chars/4
  (`--by=tokens`). Codex sessions are not counted. Agents mostly use the graph
  and read excerpts, so token data is sparse (most files show 0); it only
  confirms the three hot files below. It is a secondary signal, not the primary
  rank.

Step 2 rules: one file per PR, <= 300 changed lines, pure move (no behaviour
change), the original file keeps its public exports (re-export or facade), the
existing spec for it passes untouched.

## Ranked by score

| # | File (lines / churn / dependents) | Proposed cut |
|---|---|---|
| 1 | `apps/api/src/telegram/shared/mtproto/telegram-mtproto.client.ts` (783/26/68) | Move `errorSummary`, `getTelegramErrorCode` to `telegram-mtproto-errors.ts`, `normalizeChatId`/`telegramLongToString` to `telegram-mtproto-ids.ts`, `convertImageBufferWithSips` + invite-admin photo to a photo helper; the client keeps Telegram calls. |
| 2 | `packages/shared/src/types/telegram-ad-sales.ts` (700/16/75) | Split status unions, pricing/availability types and sale/payment types into sibling files; this file re-exports so the 75 dependents are unchanged. |
| 3 | `.../telegram-ad-sales/telegram-ad-sales.service.ts` (798/25/39) | Move pure mappers/normalizers (`mapSnapshot`, `normalizeWebsite`, `normalizeTelegramUsername`, `mapAdvertiserActivity`, `paymentStatusFromTotals`, policy defaults) to `telegram-ad-sales-mappers.ts`; `updateChannelPricing` to a pricing service. |
| 4 | `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts` (570/10/67) | Move response/error types and `TelegramChatMenuButton` to `telegram-bot-api.types.ts`; group calls by area (chat, file, webhook). |
| 5 | `.../telegram-channels/telegram-managed-post-publication.service.ts` (657/17/33) | Separate the claim/transport path from result persistence; keep per-post atomic claim; run `docs/telegram/PUBLICATION_RELIABILITY.md` regressions. |
| 6 | `.../telegram-channels/telegram-channel-access.service.ts` (697/10/47) | Move pure helpers (`channelRef`, `channelIdentityPatch`, `normalizedPlainText`, `capabilityTtlMs`) to a helpers file; capability refresh to its own service. |
| 7 | `.../telegram-channels/dto.ts` (669/13/35) | Split by concern into `dto/channel.dto.ts`, `dto/managed-post.dto.ts`, `dto/post-planner.dto.ts`, `dto/invite-links.dto.ts`; `dto.ts` re-exports. |
| 8 | `.../cross-promotion-plans/cross-promotion-plans.service.ts` (790/29/10) | Extract `create` (~215 lines) to a create service; `resumeSchedulingContext` + `remove` to a lifecycle service. |
| 9 | `apps/api/src/telegram/shared/imports/telegram-source-access.service.ts` (749/8/36) | Move `TelegramSourcePermissions` and constants to a types file; `recordDataSource` and display-name helpers to their own units. |
| 10 | `.../telegram-channels/telegram-channel-catalog.service.ts` (650/10/27) | Move `syncCutoffMetadata` and card-trend helpers to a pure module; `findOne` read path to a read service. |
| 11 | `apps/web/src/components/icons/icon-picker.tsx` (781/6/32) | Move `matchesSearch`, recent-icons storage and constants to `icon-picker-utils.ts`; grid/search panes into sibling components. |
| 12 | `.../telegram-crm/telegram-crm-runtime-manager.service.ts` (727/8/24) | Split lease handling (`acquireRuntimeLease`) and `flush`/batching from start/stop lifecycle. |
| 13 | `.../operations/ai/ai-admission.service.ts` (567/17/11) | Move `AiExecutionRequest` and related types to a types file; budget checks out of `admit`. |
| 14 | `.../telegram-channels/telegram-ai-posting-test-run.service.ts` (796/16/7) | Extract run-state/stop logic and report building into helpers. |
| 15 | `.../telegram-channels/telegram-managed-post-publisher.service.ts` (587/24/6) | Publication deadline code: only after #5, never in the same PR. |

## Ranked by tokens read (seen in transcripts)

`cross-promotion-plan-scheduling.service.ts` (17.9k tokens; move pure slot
computation out of the DB-writing service), `finance-ledger.service.ts` (15.0k),
`finance-debt.service.ts` (9.6k; extract shared-expense transaction logic),
then #15 (6.4k).

## Order for step 2

Start with the re-export splits (#2, #7: dependents unchanged), then pure-helper
moves (#1, #4, #6, #3), then service splits. Do not touch #5 and #15 near
publication slots. Hubs `PrismaService`, `CurrentUser`, `JwtUser` are small and
injected everywhere; splitting them gains nothing.

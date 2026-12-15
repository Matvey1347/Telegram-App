# Split candidates (task 76, step 1)

Generated 2026-12-15 by `node tools/agents/rank-split-candidates.mjs 25`.
Score = commits touching the file in 90 days x lines / 100 x log2(importers + 2).
Importers are counted by a filename import regex (approximation of the graph). Token-read cost per file is not recorded anywhere; lines x churn is the proxy, so the by-tokens ranking is open until agent sessions log reads per file.
146 files are over the 500-line warning limit, none over the 800 hard limit.

Step 2 rules: one file per PR, <= 300 changed lines, pure move (no behaviour
change), the original file keeps its public exports (re-export or facade), the
existing spec for it must pass untouched.

| # | File (lines / churn / importers) | Proposed cut |
|---|---|---|
| 1 | `apps/api/src/telegram/shared/mtproto/telegram-mtproto.client.ts` (783/26/66) | Move error helpers (`errorSummary`, `getTelegramErrorCode`) and `normalizeChatId`/`telegramLongToString` into `telegram-mtproto-errors.ts` / `-ids.ts`; move `convertImageBufferWithSips` + invite-admin photo into a photo helper; client keeps the Telegram calls. |
| 2 | `.../telegram-ad-sales/telegram-ad-sales.service.ts` (798/25/35) | Move pure mappers and normalizers (`mapSnapshot`, `normalizeWebsite`, `normalizeTelegramUsername`, `mapAdvertiserActivity`, `paymentStatusFromTotals`, policy defaults) to `telegram-ad-sales-mappers.ts`; `updateChannelPricing` to a pricing service. |
| 3 | `.../cross-promotion-plans/cross-promotion-plans.service.ts` (790/29/10) | Extract `create` (~215 lines) to `cross-promotion-plan-create.service.ts`, `resumeSchedulingContext` + `remove` to a lifecycle service. |
| 4 | `.../telegram-channels/dto.ts` (669/13/149) | Split by concern into `dto/channel.dto.ts`, `dto/managed-post.dto.ts`, `dto/post-planner.dto.ts`, `dto/invite-links.dto.ts`; `dto.ts` re-exports (149 importers stay untouched). |
| 5 | `packages/shared/src/types/telegram-ad-sales.ts` (700/16/41) | Split status unions, pricing/availability types and sale/payment types into sibling files; barrel keeps the names. |
| 6 | `.../telegram-channels/telegram-managed-post-publication.service.ts` (657/17/32) | Separate the publication claim/transport path from result persistence; keep per-post atomic claim in place (publication rule, run `docs/telegram/PUBLICATION_RELIABILITY.md` regressions). |
| 7 | `apps/web/src/i18n/locales/ru/telegram/posts/common.ts` (530/8/1031 via t()) | Split message object by section (`composer`, `calendar`, `history`) into spread parts; same for `en`/`uk`. Pure data, safest first PR. |
| 8 | `.../telegram-channels/telegram-managed-post-publisher.service.ts` (587/24/6) | Publication deadline code: split only after #6, never in the same PR. |
| 9 | `.../telegram-channels/telegram-ai-posting-test-run.service.ts` (796/16/7) | Extract run-state/stop logic (`stopRun`) and report building into helpers. |
| 10 | `.../cross-promotion-plans/cross-promotion-plan-scheduling.service.ts` (718/21/4) | Move slot computation (pure) out of the DB-writing service. |
| 11 | `.../telegram-channels/telegram-channel-access.service.ts` (697/10/46) | Move pure helpers (`channelRef`, `channelIdentityPatch`, `normalizedPlainText`, `capabilityTtlMs`) to `telegram-channel-access-helpers.ts`; capability refresh to its own service. |
| 12 | `apps/web/.../ad-campaigns/cross-promotion-plan-modal.tsx` (689/23/3) | Extract helper predicates and the form sections into sibling components/hooks. |
| 13 | `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts` (570/10/77) | Move response/error types and `TelegramChatMenuButton` into `telegram-bot-api.types.ts`; group calls by area (chat, file, webhook). |
| 14 | `products/finance/api/obligations/debts/finance-debt.service.ts` (701/17/6) | Extract shared-expense transaction logic (`removeSharedExpenseTransaction` and neighbours) to its own service. |
| 15 | `apps/web/.../growth/ad-sales/ad-sales-page.tsx` (741/16/6) | Extract cache options, selection state and tab bodies into hooks/components. |

Next after these: `telegram-channels-api.ts` (web, 765/23/2),
`ai-admission.service.ts` (567/17/10), `cross-promotion-plans-page.tsx` (712/29/1),
`finance-ledger.service.ts` (793/9/20).

Hubs `PrismaService`, `CurrentUser`, `JwtUser` are injected everywhere and are
small; splitting them gains nothing. Cost comes from the large files above.

Start step 2 with #7 (pure data), then #4 and #5 (re-export keeps importers
unchanged), then service splits. Do not touch #6 and #8 near publication slots.

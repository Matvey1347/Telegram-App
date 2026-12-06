# №03J-D-NOTIFICATION — PUBLISHED confirmation

**Код:** 4c1d5e40. Локальный PUBLISHED-срез проверен. №03/R-03-050 остаётся IMPLEMENTING.

## Изменения
- Для новой защищённой сделки exact proof транзакционно ставит один scoped уведомительный receipt после фактической публикации всех размещений. Legacy mixed sender при наличии native marker маршрутизируется в ту же очередь, не вызывает Bot напрямую. Чистый legacy не изменён.
- PENDING -> STARTED -> SENT/SKIPPED/UNKNOWN. Отдельный event-driven worker, один active delivery; нет Bot API в первоначальной публикации, проекции proof и deadline/delete lane. STARTED не переотдаётся после timeout/crash. До доказанного входа в RPC возможен только exact release (2 claims max, 30s backoff); stale ineligible закрывается без send. Positive Bot message ID сохраняется с destination и hash; legacy sentAt в том же коммите без изменения sale edit revision. Три bounded local-only попытки сохранения известного ответа, никогда новый remote send.
- Сверка all actual placement PUBLISHED/COMPLETED, exact operation/ACK workspace/sale/placement/channel/booking/post, pinned account/chat, ordered message IDs и stable URL; generic managed PUBLISHED не доказательство. Перед каждым действительным RPC (включая только явно отклонённый 400 custom emoji fallback) короткая transaction с sale/placement/post locks, повторным render и exact routing workspace. Concurrent new placement без смены sale revision не проходит. DISABLED/NOT_CONNECTED/NOT_CONFIGURED не объявляются SENT. Persistent crash/local failure может оставить STARTED с неизвестным итогом, автоматическое повторение запрещено.
- No idle polling, one indexed row per eligible sale; при 100 placements максимум одна логическая send attempt (один дополнительный только явно отклонённый custom-emoji 400), bounded current scope read; no N+1 на channels; retained evidence каскадом удаляется со сделкой. No production metrics/rollout.

## Verification
- actual PostgreSQL + controlled Bot: 4 focused suites / 26 tests PASS, включая exact native proof -> PENDING atomic, concurrent claims, forged/moved proof, stale sale version, changed composition after STARTED, workspace route, known message ID despite 90ms sale row contention, UNKNOWN no replay, preflight budget; fallback re-fenced.
- Publication matrix 184 suites / 1489 tests, no skips; full API 689 suites / 4981 passed (265 opt-in PG skipped; actual PG matrix отдельно). API typecheck, webpack build with checker memory adjustment, strict architecture 2700 production files, changed-line ESLint 0, graph updated. Prisma 332 replay/status up to date on disposable local PG (synthetic historical prerequisite). Web unchanged, previous 2465 PASS.
- Independent Grace design + Turing review: P1 stale sale material after claim corrected via short material fence; P2 known ACK lock contention corrected by bounded local-only settlement retry; final PASS no new P0/P1.
- Admission flag remains off. No historical automatic notification backfill (old unknown outcomes may have sent); old direct writers must drain before admission. No production push/deploy, REL-011 PR #11 9340fb4c unchanged.

## Next
SCHEDULED confirmation parity for protected single draft/schedule (LOCAL/native), reuse the same due lane and receipt with distinct kind; atomic enqueue after acceptance projection, mixed final legacy stage, scheduled sentAt independent. Then durable multi-step edit, mixed import and other open №03 requirements; live Telegram/Railway rollout still unverified.

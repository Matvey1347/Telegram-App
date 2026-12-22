---
id: 9335
title: Channel access: ChannelInlineAccessChecker (STRUCT-10)
project: nexeloq
stage: 2
status: done
order: 12060
depends: [9334]
links: docs/audits/2026-12-20-structure.md STRUCT-10
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-10. Файлы: …telegram-channel-access.service.ts:190,289.

Шаг: Выделить inline checks; существующие источники доступа и фасад переиспользовать.

Тесты до/после: Baseline-тесты + PUBLICATION_RELIABILITY.md до и после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

PR #1628. Приёмка на проде (workspace Test): в «Test Hi Bot» проверить доступ для inline-кнопок (бот-админ с правом постинга -> возможности канала возвращаются; без права -> отказ).

проверено: 2026-12-22 19:21–19:23 UTC, версия ad3dc0e63785aa21c38e942d6549ea309de3b3c8 (содержит merge PR #1628, 23425b63b). Preflight ok (2 тестовых канала). Workspace Test, Test Agent, `POST /telegram-channels/:id/inline-buttons-access/check`: «Test 2» (системный бот с правом постинга) — 201, возможности канала, canPublishInlineButtons=true; «Test Hi Bot» (сейчас называется «Улюблені листівки», бот не админ) — 400 с отказом; чужой ID — 404. До рефакторинга в тот же день (12:55 UTC, HTTP-логи) — те же 201/400. Ветка «админ без права постинга» и checkBotPublishingAccess (конвертация в rich) на проде не вызывались. Один из первых вызовов по «Test Hi Bot» дал 500 без записи в логах (correlationId 5649b452-bfe2-41c8-a40a-f131c10a0c8a), затем 7 раз подряд 400. Тестовые сущности не создавались.

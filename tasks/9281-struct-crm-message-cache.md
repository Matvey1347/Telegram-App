---
id: 9281
title: Cache patch сообщений CRM — шаг 1 (STRUCT-21)
project: nexeloq
stage: 2
status: accepting
order: 10120
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-21
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-21. Файлы: apps/web/src/lib/features/growth/telegram-crm-query.ts:136,198,288.

Шаг: Чистые patch-функции сообщений вынести в `telegram-crm-message-cache.ts`; публичные экспорты и единая фабрика `telegramCrmKeys` остаются.

Тесты до/после: Существующие cache tests (optimistic send, rollback, pagination при нескольких кэшах) до и после; при пробеле — добавить характеристический тест до переноса.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

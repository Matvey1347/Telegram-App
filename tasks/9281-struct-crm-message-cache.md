---
id: 9281
title: Cache patch сообщений CRM — шаг 1 (STRUCT-21)
project: nexeloq
stage: 2
status: done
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

проверено: 2026-12-22 UTC, версии c4940973d и (после передеплоя) e0af4f3e4, обе содержат fa426d503 и 926719f4a. Vitest CRM 59 файлов / 378 тестов и `pnpm architecture:check` зелёные; тела patch-функций совпадают с кодом до переноса; telegram-crm-query.ts 377 → 107 строк, новый файл 194. Прод, workspace Test, Test Agent, 390px, ru, чат matviikpr (разрешён владельцем): подменённый отказ отправки — оптимистичный пузырь, затем «Send failed / Retry send»; настоящая отправка ZZ-9281-20261222-ok (message cmxytgtda00310cqzo2qmxh9n, Telegram 17877) — SENT, один пузырь и после перезагрузки; удалено «Delete» из меню, после перезагрузки маркера нет (остаётся «Message deleted»). Одна отправка получила 409 «CRM runtime is active in another application instance» (сервер, во время передеплоя), повтор прошёл. Английский интерфейс не проверен (cookie локали не переключил язык; рефакторинг строк не меняет).

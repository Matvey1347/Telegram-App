---
id: 9299
title: web api.ts: telegram api-instance (STRUCT-03)
project: nexeloq
stage: 2
status: accepting
order: 10300
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-03
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-03. Файлы: apps/web/src/lib/api.ts:173,253.

Шаг: `features/telegram/api-instance.ts` с существующим `createTelegramChannelsApi` и общим клиентом; `api.ts` остаётся совместимым реэкспортом. Второй HTTP-клиент не создавать, цикла импортов не допускать.

Тесты до/после: Тесты запросов и обработки ошибок до/после, typecheck, smoke операций.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

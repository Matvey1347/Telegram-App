---
id: 9285
title: Query keys: workspace-группа (STRUCT-01)
project: nexeloq
stage: 2
status: accepting
order: 10160
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-01
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-01. Файлы: apps/web/src/lib/query-keys.ts:3.

Шаг: Создать `query-keys/workspace.ts` с существующими объектами workspace; `query-keys.ts` реэкспортирует (прежние импорты работают); CRM factory не дублировать.

Тесты до/после: Тесты массивов ключей и инвалидирования, включая workspace switch, до и после. Риск: потеря cache invalidation.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

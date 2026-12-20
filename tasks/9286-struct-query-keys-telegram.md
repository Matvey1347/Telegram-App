---
id: 9286
title: Query keys: telegram-группа (STRUCT-01)
project: nexeloq
stage: 2
status: queued
order: 10170
depends: [9285]
links: docs/audits/2026-12-20-structure.md STRUCT-01
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-01. Файлы: apps/web/src/lib/query-keys.ts:93.

Шаг: `query-keys/telegram.ts`: перенести telegram-ключи, реэкспорт из `query-keys.ts`. Публикационные ключи семантически не менять.

Тесты до/после: Тесты ключей и инвалидирования до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

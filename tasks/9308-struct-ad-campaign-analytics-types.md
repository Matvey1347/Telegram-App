---
id: 9308
title: Ad campaigns типы: analytics (STRUCT-12)
project: nexeloq
stage: 2
status: queued
order: 10390
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-12
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-12. Файлы: apps/web/src/lib/api-types/growth/ad-campaigns.ts:83,146,226.

Шаг: `ad-campaign-analytics.ts` (input/summary/history), `ad-campaigns.ts` реэкспортирует; сверить с shared contracts, второй вариант не делать.

Тесты до/после: Typecheck web/API, fixtures ответа, nullable-поля, точность денежных показателей до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

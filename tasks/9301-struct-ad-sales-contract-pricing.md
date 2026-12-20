---
id: 9301
title: Ad-sales контракт: pricing/quote (STRUCT-05)
project: nexeloq
stage: 2
status: queued
order: 10320
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-05
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-05. Файлы: packages/shared/src/types/telegram-ad-sales.ts:94,165.

Шаг: `telegram-ad-sales-pricing.ts` — pricing/quote; старый файл реэкспортирует; поля и значения не менять.

Тесты до/после: Typecheck API и web, contract fixtures, сериализация платежей/денежных полей до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

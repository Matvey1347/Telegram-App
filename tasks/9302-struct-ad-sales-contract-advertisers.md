---
id: 9302
title: Ad-sales контракт: advertisers/контакты (STRUCT-05)
project: nexeloq
stage: 2
status: queued
order: 10330
depends: [9301]
links: docs/audits/2026-12-20-structure.md STRUCT-05
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-05. Файлы: packages/shared/src/types/telegram-ad-sales.ts:394,535.

Шаг: `telegram-ad-sales-advertisers.ts` — контакты и задачи; реэкспорт.

Тесты до/после: Typecheck API/web, fixtures до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

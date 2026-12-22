---
id: 9303
title: Ad-sales контракт: availability/slots (STRUCT-05)
project: nexeloq
stage: 2
status: accepting
order: 10340
depends: [9302]
links: docs/audits/2026-12-20-structure.md STRUCT-05
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-05. Файлы: packages/shared/src/types/telegram-ad-sales.ts:263.

Шаг: `telegram-ad-sales-availability.ts` — slots; только перенос типов. Если шаг требует правок runtime/scheduling-полей — остановиться и перенести карточку за gate.

Тесты до/после: Typecheck API/web, fixtures до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

---
id: 9305
title: Ad-sales сервис: AnalyticsFacade (STRUCT-06)
project: nexeloq
stage: 2
status: accepting
order: 10360
depends: [9304]
links: docs/audits/2026-12-20-structure.md STRUCT-06
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-06. Файлы: apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.service.ts:501,555.

Шаг: `TelegramAdSalesAnalyticsFacade` по тому же шаблону; контракт DI зафиксировать до миграции потребителей.

Тесты до/после: Контроллерные тесты аналитики до/после; money regression.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

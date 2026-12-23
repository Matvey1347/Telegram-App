---
id: 9305
title: Ad-sales сервис: AnalyticsFacade (STRUCT-06)
project: nexeloq
stage: 2
status: done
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

проверено: 2026-12-22, версия dbffaccd00f47d0c9f6d91fa16534231f0d1b0ef, прод API под Test Agent в workspace Test (preflight --required-channels 2 ok): analytics summary, overview, channels/:id, revenue-series, pricing-series, inventory, inventory/details, alerts, price-fill-correlation — 200; revenue-scenario — 201, денежные поля строками ("0", "10.00"); inventory/rebuild с dryRun=true — 201, снапшоты не записаны; несуществующая сеть — 404. Денежные значения в Test нулевые (продаж нет), ненулевые суммы на проде не проверялись; тестовые данные не создавались.

проверено: 2026-12-22 (UTC), API 0f97a7b44, web b8966faf2, прод, workspace `Test`, Test Agent. Код #1663 в API. Локально jest telegram-ad-sales и `architecture:check` зелёные; все GET `telegram-ad-sales/analytics/*` (summary, overview, revenue-series, pricing-series, inventory, inventory/details, alerts, price-fill-correlation, channels/:id) вернули 200. Данные не создавались.

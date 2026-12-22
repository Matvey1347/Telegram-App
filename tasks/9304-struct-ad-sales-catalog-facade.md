---
id: 9304
title: Ad-sales сервис: CatalogFacade (STRUCT-06)
project: nexeloq
stage: 2
status: done
order: 10350
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-06
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-06. Файлы: apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.service.ts:435,477.

Шаг: `TelegramAdSalesCatalogFacade` на существующих операциях `createOperations`; публикационные методы не переносить.

Тесты до/после: Контроллерные тесты доступа и ответов каталога до/после; money regression.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 17:03 UTC, версия c103f6e866b79e66eadb5dbf80e40f5160dcc0d5 (содержит ab193b53d, #1562), API под Test Agent в workspace Test, канал «Test Hi Bot»: preferences, products, by-channels, channel products, setup, policy, price-history, baseline — 200; без токена 401, чужой channelId 404; создан продукт ZZ-9304-20261222 (cmxyydvnc004n0cpu48o0nrlh), PATCH цены 12.5→13.75, денежные поля строками, удалён (200), продуктов до/после 4/4, остатков нет. PUT pricing/policy/preferences и policy/recommend на проде не вызывались.

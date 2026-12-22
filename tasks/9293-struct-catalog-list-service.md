---
id: 9293
title: Каталог каналов: ListService (DI) (STRUCT-20)
project: nexeloq
stage: 2
status: accepting
order: 10240
depends: [9292]
links: docs/audits/2026-12-20-structure.md STRUCT-20
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-20. Файлы: apps/api/src/domains/telegram/telegram-channels/telegram-channel-catalog.service.ts:606.

Шаг: При необходимости `TelegramChannelCatalogListService` с делегирующим фасадом; DI отдельным PR после mapper.

Тесты до/после: Nest compilation, ответы list до/после, число запросов.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

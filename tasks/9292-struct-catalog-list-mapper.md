---
id: 9292
title: Каталог каналов: list mapper (STRUCT-20)
project: nexeloq
stage: 2
status: done
order: 10230
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-20
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-20. Файлы: apps/api/src/domains/telegram/telegram-channels/telegram-channel-catalog.service.ts:118,516.

Шаг: `telegram-channel-catalog-list.mapper.ts` — чистое преобразование списка, частями ≤300 строк; существующие select и pagination переиспользовать.

Тесты до/после: Сравнить ответы list до/после: фильтры, порядок, pagination, workspace isolation; зафиксировать число запросов (без N+1).

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 UTC, версия eb894b3507e9 (api, содержит 90eacfe86), web 137822cef; рефакторинг без изменения поведения: jest telegram-channel-catalog 2 набора/11 тестов зелёные (фильтры, порядок, pagination, изоляция workspace, постоянное число запросов), pnpm architecture:check ok, service 664→508 строк, mapper 252, health api/web ok; прод-данные не создавались.

---
id: 9280
title: SSE-парсер CRM в отдельный модуль (STRUCT-17)
project: nexeloq
stage: 2
status: accepting
order: 10110
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-17
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-17. Файлы: apps/web/src/lib/features/growth/telegram-crm-api.ts:364,393.

Шаг: Вынести parseCrmEventStreamChunk и fetchCrmEventStream в `telegram-crm-event-stream.ts`; REST-методы и прежние экспорты `telegram-crm-api.ts` оставить (реэкспорт); обычный transport не дублировать.

Тесты до/после: Характеристические тесты до переноса: дробление SSE по границам чанков, ошибка потока, отмена; REST tests без изменений. Не добавлять polling.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.
проверено: 2026-12-21 UTC, версия api 2950cd35f / web 0bd68fe46 (оба содержат 90f497df7), рефакторинг без UI: реэкспорт fetchCrmEventStream/parseCrmEventStreamChunk/CrmEventStreamOptions сохранён, telegram-crm-api.ts 424→367 строк, новый модуль 64 строки; vitest telegram-crm* 17/17 зелёные, architecture:check проходит; тестовых данных на проде не создавалось

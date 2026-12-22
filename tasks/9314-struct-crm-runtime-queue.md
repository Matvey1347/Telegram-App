---
id: 9314
title: CRM runtime: чистая CrmRuntimeQueue (STRUCT-27)
project: nexeloq
stage: 2
status: accepting
order: 10450
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-27
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-27. Файлы: apps/api/src/domains/telegram/telegram-crm/telegram-crm-runtime-manager.service.ts:441,518.

Шаг: `CrmRuntimeQueue` (enqueue/flush/overflow) как чистый класс с тестами; пока не подключать. Новые timers не добавлять.

Тесты до/после: Порядок сообщений, overflow до/после; характеристические тесты manager до переноса.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

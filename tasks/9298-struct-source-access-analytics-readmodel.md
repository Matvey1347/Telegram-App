---
id: 9298
title: Source access: read-model analytics (STRUCT-15)
project: nexeloq
stage: 2
status: accepting
order: 10290
depends: [9297]
links: docs/audits/2026-12-20-structure.md STRUCT-15
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-15. Файлы: apps/api/src/telegram/shared/imports/telegram-source-access.service.ts:330.

Шаг: Отдельный read-model выбора источников аналитики (НЕ публикации); выбор публикационного источника оставить на месте.

Тесты до/после: Тесты выбора источника аналитики до/после, workspace isolation.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

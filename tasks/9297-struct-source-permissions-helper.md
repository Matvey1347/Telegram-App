---
id: 9297
title: Source access: чистые нормализаторы разрешений (STRUCT-15)
project: nexeloq
stage: 2
status: accepting
order: 10280
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-15
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-15. Файлы: apps/api/src/telegram/shared/imports/telegram-source-access.service.ts:48,76.

Шаг: `telegram-source-permissions.ts`: normalizeMtprotoPermissions/normalizeBotPermissions; сервис использует helper и существующие Prisma-запросы.

Тесты до/после: Матрица разрешений bot/MTProto, null, устаревшие поля, workspace isolation до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

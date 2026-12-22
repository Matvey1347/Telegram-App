---
id: 9297
title: Source access: чистые нормализаторы разрешений (STRUCT-15)
project: nexeloq
stage: 2
status: done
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

проверено: 2026-12-22 12:58 UTC, версия f768a99d9619ed97d619bbcec86b5131e425fdd3, прод API под Test Agent в workspace Test: preflight 2 канала ok; после перепроверки прав (system-bot-access, inline-buttons-access, sync-now) роли и права bot/MTProto в `sources` обоих каналов совпали с матрицей нормализаторов по `rawPermissions`; `analytics-sources` и `publishing-capabilities` 200; чужой workspace 403, неизвестный канал 404. Тестовые сущности не создавались; перепроверка записала у «Test Hi Bot» штатный статус доступа системного бота (BOT, UNKNOWN: бот не админ), удаления в приложении нет.
Вне задачи: `sync-now` канала «Test 2» дважды дал 500 через 30 с (web-прокси, socket hang up); в логах WARN `telegramPostPerformance.upsert` при пересчёте AI Posting; один разовый 500 у `system-bot-access/check`, повтор 201.

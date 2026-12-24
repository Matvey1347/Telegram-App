---
id: 9315
title: CRM runtime: подключить очередь в manager (STRUCT-27)
project: nexeloq
stage: 2
status: done
order: 10460
depends: [9314]
links: docs/audits/2026-12-20-structure.md STRUCT-27
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-27. Файлы: apps/api/src/domains/telegram/telegram-crm/telegram-crm-runtime-manager.service.ts:82,155,291,569.

Шаг: Wiring очереди в существующий manager (≤300 строк); lifecycle и lease сохранить.

Тесты до/после: Reconnect, shutdown, потеря lease, порядок до/после; риск потери событий и гонок.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 UTC, версия 2a417e2b27b15c713042deb518f7df6b9bc24d81, код 449bf1ef0 входит в деплой API (merge-base), health api/www ok; manager 726→722 строк, pnpm architecture:check проходит; чистый рефакторинг без изменения поведения, тестовых данных на проде не создавалось; затронутые jest-спеки локально не запускались (нет node_modules в worktree), CI PR #1496 был зелёным при мердже.

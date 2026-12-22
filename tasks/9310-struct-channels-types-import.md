---
id: 9310
title: Telegram channels типы: import (STRUCT-16)
project: nexeloq
stage: 2
status: done
order: 10410
depends: [9309]
links: docs/audits/2026-12-20-structure.md STRUCT-16
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-16. Файлы: apps/web/src/lib/api-types/telegram/telegram-channels.ts:237,265.

Шаг: `telegram-channel-import-types.ts` после sync.

Тесты до/после: Typecheck и fixtures import до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 13:25 UTC, версия ae7fd591a0187ceae6b4c8a66b8565f723cf86b6 (api; web 7e964053c, обе содержат bdc132738). Preflight с двумя каналами ok; тесты api-types/telegram, typecheck web и architecture:check прошли; telegram-channels.ts 252 строки. Прод, workspace Test, Test Agent: оба тестовых канала видны, диалог импорта открывается на 390px, ошибок страницы нет. Импорт не отправлялся, тестовые данные не создавались.

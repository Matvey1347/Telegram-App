---
id: 9310
title: Telegram channels типы: import (STRUCT-16)
project: nexeloq
stage: 2
status: accepting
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

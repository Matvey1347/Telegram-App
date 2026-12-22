---
id: 9306
title: CRM контракт: analytics types (STRUCT-07)
project: nexeloq
stage: 2
status: accepting
order: 10370
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-07
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-07. Файлы: packages/shared/src/types/telegram-crm.ts:198,331.

Шаг: `telegram-crm-analytics.ts`, реэкспорт из старого файла; не повторять R267, обратный type import не восстанавливать.

Тесты до/после: Typecheck API/web, сериализованные fixtures, публичные type imports.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

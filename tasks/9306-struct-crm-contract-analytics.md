---
id: 9306
title: CRM контракт: analytics types (STRUCT-07)
project: nexeloq
stage: 2
status: done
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

проверено: 2026-12-22 UTC, версия 2a417e2b27b15c713042deb518f7df6b9bc24d81 (api) / 6099752d86e9462d6798096c0c1d976b1fdaa139 (web), оба содержат d7b7eb867; contract spec telegram-crm-analytics зелёный, tsc shared/api/web без CRM-ошибок, pnpm architecture:check проходит, telegram-crm-analytics.ts 22 строки, telegram-crm.ts 410 строк; тестовые данные не создавались.

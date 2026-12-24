---
id: 9307
title: CRM контракт: message types (STRUCT-07)
project: nexeloq
stage: 2
status: done
order: 10380
depends: [9306]
links: docs/audits/2026-12-20-structure.md STRUCT-07
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-07. Файлы: packages/shared/src/types/telegram-crm.ts:365,400.

Шаг: `telegram-crm-messages.ts` после проверки циклов; бизнес-поля не менять.

Тесты до/после: Typecheck, fixtures до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 UTC, версия 7e964053c7878f4373703d736227f8388eccc4eb (API, web; содержит 3fb228fc2), preflight ok; публичные экспорты shared до/после PR #1495 идентичны (996/996); contract spec и jest telegram-crm, tsc api/web, architecture:check зелёные; на проде read-only под Test Agent в workspace Test: inbox 200, 20 диалогов, страницы сообщений 5 диалогов (100 сообщений) — 200, поля items/nextCursor/hasMore и message соответствуют контракту. UI не проверялся (изменение только типов). Тестовые данные не создавались.

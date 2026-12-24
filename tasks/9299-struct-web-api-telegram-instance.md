---
id: 9299
title: web api.ts: telegram api-instance (STRUCT-03)
project: nexeloq
stage: 2
status: done
order: 10300
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-03
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-03. Файлы: apps/web/src/lib/api.ts:173,253.

Шаг: `features/telegram/api-instance.ts` с существующим `createTelegramChannelsApi` и общим клиентом; `api.ts` остаётся совместимым реэкспортом. Второй HTTP-клиент не создавать, цикла импортов не допускать.

Тесты до/после: Тесты запросов и обработки ошибок до/после, typecheck, smoke операций.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 UTC, версия 0a0647f856eb (api+web health совпали), коммит 0254f3efb в деплое; api-telegram-exports.test.ts 23/23 зелёные, tsc --noEmit чисто, architecture:check passed, api-instance.ts 68 строк, api.ts 371→меньше (реэкспорт совместим); тестовых данных не создавалось (рефакторинг без UI).

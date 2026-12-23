---
id: 9312
title: Locale en/common: actions (STRUCT-18)
project: nexeloq
stage: 2
status: done
order: 10430
depends: [9311]
links: docs/audits/2026-12-20-structure.md STRUCT-18
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-18. Файлы: apps/web/src/i18n/locales/en/common.ts.

Шаг: `common-actions.ts` по тому же шаблону; риск коллизии spread.

Тесты до/после: То же сравнение дерева ключей.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 (UTC), API 0f97a7b44, web b8966faf2, прод, workspace `Test`, Test Agent. Код #1586 в web. Локально vitest i18n (дерево ключей, `common-characterization.test.ts`) и `architecture:check` зелёные; дымовая: настройки и диалоги открываются, сырых ключей `common.*` в тексте нет. Данные не создавались.

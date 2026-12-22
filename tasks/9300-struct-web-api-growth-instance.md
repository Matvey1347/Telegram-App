---
id: 9300
title: web api.ts: growth api-instance (STRUCT-03)
project: nexeloq
stage: 2
status: accepting
order: 10310
depends: [9299]
links: docs/audits/2026-12-20-structure.md STRUCT-03
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-03. Файлы: apps/web/src/lib/api.ts:279,346.

Шаг: `features/growth/api-instance.ts` по тому же шаблону.

Тесты до/после: Те же проверки.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

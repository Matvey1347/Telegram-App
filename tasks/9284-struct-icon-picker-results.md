---
id: 9284
title: Icon picker: IconPickerResults — шаг 2 (STRUCT-22)
project: nexeloq
stage: 2
status: accepting
order: 10150
depends: [9283]
links: docs/audits/2026-12-20-structure.md STRUCT-22
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-22. Файлы: apps/web/src/components/icons/icon-picker.tsx:257,377,503.

Шаг: Выделить `IconPickerResults` для секций результатов; picker остаётся единственной точкой входа.

Тесты до/после: Те же тесты picker до и после; мобильная вёрстка ~390px без изменений.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

---
id: 9284
title: Icon picker: IconPickerResults — шаг 2 (STRUCT-22)
project: nexeloq
stage: 2
status: done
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

## Приёмка (2026-12-22)

- Health: api `8ba2a380f`, www `a815f14df` — содержат #1704; страницы открываются. Groshly этот picker не использует.
- Прод, workspace Test, Test Agent, `/settings`, 390px, ru и en, только чтение (записи заблокированы, язык подменён на клиенте): picker открывается без горизонтальной прокрутки, есть секции и их кнопки, «Флаги» прокручивает список, поиск находит результаты (ru «еда», en «fire»), пустой результат локализован.
- Выбор emoji и своей иконки на проде не проверялся (это запись); покрыт тестами #1704. Секция Recent у Test Agent пуста.

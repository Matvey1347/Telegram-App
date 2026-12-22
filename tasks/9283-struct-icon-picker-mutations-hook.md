---
id: 9283
title: Icon picker: хук мутаций — шаг 1 (STRUCT-22)
project: nexeloq
stage: 2
status: accepting
order: 10140
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-22
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-22. Файлы: apps/web/src/components/icons/icon-picker.tsx:124,144,244.

Шаг: Выделить `useIconPickerMutations` для текущих мутаций; переиспользовать `useIconPickerPosition` и IconAvatar.

Тесты до/после: До и после: выбор emoji/custom, загрузка с ошибкой, recent icons, клавиатура, закрытие. Риск optimistic state и accessibility.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

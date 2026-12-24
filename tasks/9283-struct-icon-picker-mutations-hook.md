---
id: 9283
title: Icon picker: хук мутаций — шаг 1 (STRUCT-22)
project: nexeloq
stage: 2
status: done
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

Дымовая проверка прода 2026-12-22 21:36 UTC: api `dbffaccd`, web `28e0c70f`, groshly `b8966faf` содержат 439049abd (#1467); health ok, nexeloq и groshly отвечают 200. Данные на проде не создавались.

проверено: 2026-12-22 (UTC), API 0f97a7b44, web b8966faf2, прод, workspace `Test`, Test Agent. Код #1467 в обеих версиях. Локально vitest icon-picker и `architecture:check` зелёные. На 390px: поиск и выбор эмодзи (`POST /icons/emoji` 201), «Недавние», закрытие по Escape, подменённый отказ загрузки не подвешивает окно, загрузка (200) и сохранение своего значка (201). Две созданные иконки удалены (`ZZ-9283-20261222`). Замечено отдельно: в настройках workspace кнопка не показывает новый значок до сохранения — так было и до переноса.

---
id: 9459
title: Настройки канала — ссылка для папок необязательна
project: nexeloq
stage: 1
origin: owner
status: done
order: 9459
depends: []
links: чат владельца 2026-12-21
estimate: 1
---

## Сценарий приёмки

- В Appearance звёздочкой отмечены ссылки Public, Main, VP, Bot, Newsletter и Audience transfer.
- Без ссылки Folders этап получает галочку при наличии шести обязательных ссылок. Если остальные этапы завершены, общий Setup показывает 100%.
- Отсутствие любой обязательной ссылки оставляет этап незавершённым.

проверено: 2026-12-22 (UTC), API 0f97a7b44, web b8966faf2, прод, workspace `Test`, Test Agent. Код #1360 в обеих версиях. На 390px, канал «Test 2», Appearance: звёздочки у Public, Main, VP, Bot, Newsletter и Audience transfer, у Folders нет; после выбора шести ссылок без Folders Setup вырос с 20% до 40% (этап засчитан). Форма не сохранялась. Локально `channel-settings-completion.test.ts` зелёный (100% при остальных этапах).

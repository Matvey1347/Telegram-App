---
id: 9713
title: "Новый дизайн: закуп рекламы"
project: nexeloq
stage: 2
status: accepting
order: 14
depends: [9702, 9704, 9705]
links:
origin: owner
estimate: 4
---
Кампании строками с ценой подписчика; таблица, гипотезы, промо, фильтры под «⋯»; страница кампании в новых блоках.

Спецификация: `docs/design-system/nexeloq-v2/SPEC.md` (правила двух дизайнов в разделе 1). Группа 3; файлы: `growth/ad-campaigns/v2/* (кроме mutual-promotion), growth/promos`.

Приёмка: Сценарий e2e `campaign-link` проходит в обоих дизайнах; каждое действие старого меню кампании доступно.

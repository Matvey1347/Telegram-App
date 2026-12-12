---
id: 22
title: Кампании: клик открывает редактирование, высота поля промо
project: nexeloq
stage: 1
status: in_progress
order: 38
depends: []
links: 
estimate: 1
---
Клик по кампании должен открывать модалку редактирования. Поле «промо» по высоте больше полей member/all channel, выровнять. Мелкая UI-правка.

Реализация: строка таблицы кампаний (`apps/web/src/components/features/growth/ad-campaigns/campaigns-table.tsx`) открывает `onEdit` по клику, кроме кликов по интерактивным элементам внутри строки; триггер `MultiSelect` (`apps/web/src/components/ui/multi-select.tsx`) использует `py-1` вместо `py-2`, чтобы выбранные чипы промо не увеличивали поле выше `min-h-9`.

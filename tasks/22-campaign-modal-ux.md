---
id: 22
title: Кампании: клик открывает редактирование, высота поля промо
project: nexeloq
stage: 1
status: done
order: 38
depends: []
links: commit c7735605
estimate: 1
---
Клик по кампании должен открывать модалку редактирования. Поле «промо» по высоте больше полей member/all channel, выровнять. Мелкая UI-правка.

Реализация: строка таблицы кампаний (`apps/web/src/components/features/growth/ad-campaigns/campaigns-table.tsx`) открывает `onEdit` по клику, кроме кликов по интерактивным элементам внутри строки; триггер `MultiSelect` (`apps/web/src/components/ui/multi-select.tsx`) использует `py-1` вместо `py-2`, чтобы выбранные чипы промо не увеличивали поле выше `min-h-9`.

Проверка (2026-12-13): c7735605 в `main` и в живом деплое Nexeloq Web (Railway deployment d261e523, SUCCESS, commit 00a3d994 содержит c7735605; в собранных исходниках есть `INTERACTIVE_SELECTOR` и `py-1` у MultiSelect). Регрессионные тесты `campaigns-table.test.tsx` и `multi-select.test.tsx` проходят. Тестовых данных не создавалось. Визуальная проверка в браузере под логином владельца агенту недоступна.

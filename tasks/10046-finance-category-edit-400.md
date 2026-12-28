---
id: 10046
title: "Деньги: изменение категории не сохраняется, сервер отвечает 400"
project: nexeloq
stage: 2
status: in_progress
order: 9
depends: []
origin: agent
estimate: 1
---
Найдено при приёмке 9994 на проде (4be358ab, 2026-12-26), в новом и в старом дизайне. Баг был и до 9994.

Как увидеть: `/new/finance#categories`, открыть свою категорию, «Изменить», новое название, «Сохранить». `PATCH /api/finance/categories/:id` возвращает 400 «property type should not exist», название прежнее. В `/old/finance` то же.

Причина: `CategoryModal` (`apps/web/src/components/features/finance/internal/finance-overview-modals.tsx`) всегда отправляет `type`, а `UpdateFinanceCategoryDto` принимает только `name` и `iconId`.

Приёмка: название и значок своей категории меняются в `/new/finance` и `/old/finance` на 390 и 1440 px и остаются после перезагрузки; значок системной категории тоже сохраняется; создание категории с типом работает как раньше. Регрессионный тест: при изменении `type` не отправляется.

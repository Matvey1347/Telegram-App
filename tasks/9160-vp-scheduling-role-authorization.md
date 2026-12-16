---
id: 9160
title: Проверять права роли при постановке ВП на публикацию
project: nexeloq
stage: 1
status: accepting
order: 0
depends: []
links: R157; apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plans.controller.ts; apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-schedule-admission.service.ts
origin: agent
estimate: 3
---
Аудит R157: маршрут schedule-jobs для ВП передаёт запрос в createAndSchedule, который выбирает workspace по членству и создаёт план/задачу без явной проверки разрешений роли. Проверить все HTTP-пути создания, запуска, переноса и удаления ВП и обеспечить необходимые разрешения на границе запроса, сохраняя права каждого owner и изоляцию ролей.

Приёмка: регрессии публичного API для owner, разрешённой и ограниченной роли и чужого workspace; убедиться, что запрещённый вызов не создаёт план или job. Сохранить deadline, атомарные claims и независимость публикационной линии от сторонних задач; выполнить применимые проверки PUBLICATION_RELIABILITY.md. Прод-данные не создавать.

PR #597 влит: роль проверяется на границе запроса для всех мутирующих маршрутов ВП и папок ВП (CrossPromotionPermissionGuard, регрессии публичного API: owner, разрешённая и ограниченная роль, чужой workspace, запрещённый вызов не создаёт план/job). Проверено локально по спецификации; прод-данные не создавались.

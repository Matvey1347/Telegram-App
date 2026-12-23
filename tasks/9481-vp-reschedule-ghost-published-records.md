---
id: 9481
title: "Перенос ВП оставляет отменённые отложенные посты со статусом PUBLISHED"
project: nexeloq
stage: 2
status: accepting
order: 9481
depends: []
links: найдено при приёмке 157
origin: agent
estimate: 2
---
Найдено на проде 2026-12-22 (workspace Test).

После переноса запланированной ВП отменённые нативные отложенные посты остаются
записями managed posts со статусом PUBLISHED (telegramRemoteStatus
AUTO_DELETED, ставит `deletePublishedManagedPosts`) и будущим `scheduledAt`.
Это вводит в заблуждение: пост, который не выходил, выглядит опубликованным.

Приёмка: перенести тестовую ВП — отменённые записи не показываются как
опубликованные; регрессионный тест воспроизводит перенос.

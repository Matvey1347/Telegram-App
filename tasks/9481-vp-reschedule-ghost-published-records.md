---
id: 9481
title: "Перенос ВП оставляет отменённые отложенные посты со статусом PUBLISHED"
project: nexeloq
stage: 2
status: done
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

проверено: 2026-12-23 UTC, версия API 1465c0cefec05df1dc8bef7f28275b3df9a0820a, прод workspace Test (Test Agent, через API): создана ВП ZZ-9481-1223 с отложенным постом в «Test 2» (cps3da41327daa2aba838a169, пост cmxzgk8ci099k0cp857vynitt) и перенесена на +1,5 ч: старая запись удалена (404), новая cmxzgko1d09ge0cp8zn67v4qh SCHEDULED на новое время, записей PUBLISHED с будущим scheduledAt нет. ВП удалена, записей с маркером не осталось. UI отдельно не открывался.

---
id: 9541
title: "Удаление поста из приложения оставляет ссылку на него в плане ВП и пост в канале"
project: nexeloq
stage: 1
status: accepting
order: 9541
depends: [9525]
links: "Issue #1857"
origin: agent
estimate: 2
---
`deleteManagedPostsBatch` (`telegram-managed-post-deletion.service.ts`) и `deleteManagedPost`
(`telegram-managed-post-move.service.ts`) удаляют запись опубликованного поста, не проверяя
ссылки из `CrossPromotionPlan.placementPostIds`. Сообщение остаётся в канале, и после срока
его никто не удалит. Такое удаление для активной или запланированной ВП должно отклоняться
с понятной причиной (или сначала удалять пост из Telegram). Что удалило пост в #1833,
не установлено. Приёмка: регрессионный тест на оба пути.

---
id: 9159
title: Проверять разрешения роли при планировании постов
project: nexeloq
stage: 1
status: in_progress
order: 0
depends: []
links: R157; apps/api/src/domains/telegram/telegram-channels/telegram-channels.controller.ts; apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-publication.service.ts
origin: agent
estimate: 3
---
Аудит R157: прямая публикация проверяет posts.publish, а HTTP-операции schedule и schedule-stream передают запрос в scheduleManagedPost, который определяет workspace по членству без явной проверки posts.schedule. Проверить и закрыть этот путь и аналогичные пользовательские пути планирования/переноса, не помещая проверки запросов в фоновую публикационную линию.

Приёмка: регрессии на публичном API показывают отказ ограниченной роли без разрешения, успех владельца и разрешённой роли, изоляцию workspace; проверить обычный и stream-маршруты. Сохранить публикационные дедлайны и атомарные claims; выполнить применимые проверки PUBLICATION_RELIABILITY.md. Прод-данные не создавать.

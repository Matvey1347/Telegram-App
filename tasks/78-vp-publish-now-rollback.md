---
id: 78
title: ВП: откат неудачного «Опубликовать сейчас» оставляет сообщения в каналах
project: nexeloq
stage: 1
status: in_progress
order: 12
depends: []
links: найдено при плане R27 (PR #75); PR: fix/vp-publish-now-rollback-78
estimate: 3
---
При сбое «Опубликовать сейчас» у ВП откат удаляет у уже опубликованных постов только строки в базе, сообщения остаются в каналах без учёта (cross-promotion-placement-publisher.ts rollback и telegram-managed-post-move.service.ts deleteManagedPost). Откат должен удалять и сообщения в Telegram (или оставлять запись для повторной попытки), с учётом идентичности сообщений. Критичный путь публикаций: дедлайн-регрессии из docs/telegram/PUBLICATION_RELIABILITY.md, регрессия на частичный сбой, очистка тестовых данных по AGENTS.md.

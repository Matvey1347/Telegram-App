---
id: 9470
title: Premium emoji in organic Bot API publication reports
project: nexeloq
stage: 1
origin: owner
status: blocked
order: 9470
depends: []
links: issue #1402
estimate: 1
---

On a local test workspace, publish a scheduled organic Bot API post and verify its Telegram group acknowledgement displays Nexeloq emoji, the channel, title and slot, timestamps, sender and post link. An explicit custom emoji rejection uses Unicode fallback. A lost response does not trigger a repeat notification.

Блокер (нужен владелец): откройте в Telegram группу «Test Nexeloq Group» и пришлите скриншот сообщения «Опубліковано · Test 2» за 22.12.2026 21:18 UTC (метка ZZ-9470-20261223).

Уже проверено: 2026-12-22 (UTC), прод, workspace Test, канал «Test 2»: органический пост опубликован через Bot API (https://t.me/c/3988203250/391), запуск `telegram.managed_posts.organic_bot_report` в 21:18:06 сообщил «sent 1, 0 failed»; пост удалён, уведомления канала выключены обратно. Отказ custom emoji → Unicode и отсутствие повтора при потерянном ответе покрыты регрессиями (зелёные). Не видно только само сообщение в группе: агентам нечем читать группу. После скриншота с эмодзи Nexeloq, каналом, заголовком, временем, отправителем и ссылкой задача закрывается.

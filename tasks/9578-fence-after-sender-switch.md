---
id: 9578
title: Пост не застревает, если claim истёк сразу после смены отправителя
project: nexeloq
stage: 1
status: in_progress
order: 1
depends: []
links: аудит публикации 24.12.2026; docs/telegram/PUBLICATION_RELIABILITY.md
origin: agent
estimate: 1
---

Основной бот отказал, операция передана резервному, и до запроса в Telegram закончился дедлайн или claim.
Журнал записывал `REJECTED` без кода. Следующий claim снова начинает с основного бота, а операция числится за
резервным: каждая попытка падает с «outcome is unknown», хотя отправки не было. Пост не выходит никогда.

Найдено чтением кода и воспроизведено тестом. На проде за 7 дней таких записей не было.

## Приёмка

После срыва до отправки следующий claim отправляет пост тем отправителем, которого выбрал. `STARTED`, `UNKNOWN`
и `ACKED` другому отправителю по-прежнему не передаются.

## Регрессионный тест

`telegram-managed-post-sender-failover.postgres.integration.spec.ts`: «sends through the primary again when the
claim ended between the switch and the send».

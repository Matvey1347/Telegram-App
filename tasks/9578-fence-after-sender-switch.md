---
id: 9578
title: Пост не застревает, если claim истёк сразу после смены отправителя
project: nexeloq
stage: 1
status: done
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
Если резерв выбрали из-за паузы 429 у основного бота, операция возвращается к нему вместе с паузой: до её конца
бот не вызывается, а следующий claim через обычные 30 секунд снова может взять резерв.

## Регрессионный тест

`telegram-managed-post-sender-failover.postgres.integration.spec.ts`: «sends through the primary again when the
claim ended between the switch and the send», «keeps the pause when the claim ended before the reserve sent anything».

проверено: 2026-12-25 05:58 UTC, версия 39af28468c2ca1d9f479be4a59357183e8de8d8b (содержит PR #2100, merge 2f9255e1a). Срыв claim между сменой отправителя и отправкой на проде вызвать нельзя, поэтому он проверен регрессией на том же коде API (PostgreSQL, 63/63 в failover и dispatcher). На проде: пост ZZ-9578-20261225 с кнопкой в Test 2, LOCAL, опубликован ботом с первой попытки (журнал ACKED, message 503); сообщение удалено из Telegram, пост удалён через приложение (404). В журнале нет REJECTED без кода, застрявших PUBLISHING нет.

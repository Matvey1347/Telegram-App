---
id: 10128
title: "Сквозной тест очистки событий ссылок бота"
project: nexeloq
stage: 1
status: in_progress
order: 10128
depends: [10053]
origin: agent
estimate: 1
---

Issue: https://github.com/Matvey1347/Telegram-App/issues/2666

После выката #2665 добавить PostgreSQL-тест существующей ежедневной очистки
TelegramBotInviteEvent: она удаляет события пакетами по occurredAt после семи
дней, не меняет счётчики ссылки, а повторная доставка устаревшего события не
засчитывается. Новый таймер и повторную реализацию очистки не добавлять.

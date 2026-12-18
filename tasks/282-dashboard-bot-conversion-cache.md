---
id: 282
title: Дашборд: конверсия в заявки в бота = заявки через бота / все заявки за период, с кэшем
project: nexeloq
stage: 1
status: accepting
order: 282
depends: [279]
links: слова владельца 2026-12-18; R282; задача 279
origin: owner
estimate: 2
---
Определение владельца: за период принято N заявок на вступление, из них B прошли через бота, конверсия B/N (1000 заявок, 400 через бота = 40%), под цифрой «400 из 1000». Просмотры не используются. «Нет данных» только при 0 заявок; если история короче периода — «Данные с X».

Кэш: суточные агрегаты `DashboardBotRequestDay` (миграция вместе со schema.prisma), период суммирует готовые дни, сегодня — лёгкий запрос с TTL 60 с. Описание: `docs/dashboard-bot-request-conversion.md`.

## Прогресс

`readBotRequestConversion` (dashboard-bot-request-conversion.ts), контракт `botRequestConversion {total, bot, conversion, since}` в `packages/shared`, карточка `DashboardBotConversion`. Тесты: формула, 0 заявок, второй запрос без обращения к данным, «с даты X».

Смержено в #969; ждёт дымовой проверки прода после деплоя (проверяющий закрывает как done).

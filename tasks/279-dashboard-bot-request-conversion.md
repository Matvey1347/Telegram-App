---
id: 279
title: Дашборд: большая цифра — конверсия в заявки в бота за выбранный период
project: nexeloq
stage: 1
status: in_progress
order: 279
depends: [107]
links: слова владельца 2026-12-18; R279; задачи 107, 111
origin: owner
estimate: 2
---
Большая цифра сверху дашборда: конверсия в заявки в бота за выбранный период с дельтой к прошлому периоду (п.п.). Определение и формула: `docs/dashboard-bot-request-conversion.md`.

## Прогресс

Формула `aggregateRequestConversion` (campaign-funnel.ts), поле `botRequestConversion` в периодах `/dashboard/comparison`, блок `DashboardBotConversion` вверху дашборда.

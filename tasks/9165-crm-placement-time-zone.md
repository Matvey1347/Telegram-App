---
id: 9165
title: CRM All deals: время в колонке Placement в часовом поясе сделки
project: nexeloq
stage: 1
status: in_progress
order: 9165
depends: [1]
links: R264; запрос владельца 2026-12-17
origin: owner
estimate: 1
---

Причина: `ad-sale-placement-lifecycle-preview.tsx` форматировал `scheduledAt`/`publishedAt` без часового пояса,
то есть в поясе браузера, а модалка сделки выбирает слоты в `placement.timezone` (Europe/Kyiv).
Правка: `lifecycleLabel` передаёт `placement.timezone` в общий `formatDateTime`. Данные в БД не менялись.
Тест: слот 18:10 Kyiv (зима и лето) показывается как 18:10 при TZ=UTC и TZ=America/New_York.
Не вошло: аналитика `recentSales` (telegram-channel-ad-sales-section) не отдаёт timezone в API, нужна отдельная задача;
мобильная таблица (`min-w-[900px]` в `.table-scroll`) скроллится горизонтально, читаемость 360-430px: отдельная задача.

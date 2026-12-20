---
id: 2175
title: Единый UX модалок Telegram: импорт календаря
project: nexeloq
stage: 2
status: accepting
order: 2175
depends: [2173]
links: задача 2173
origin: owner
estimate: 2
---
Продолжение 2173: применить примитивы задачи 210 (`useModalAction`, `Modal loading`) к окну импорта календаря (`telegram-calendar-import-modal.tsx`, `scheduleAutoPlannerPreview`, превью автопланировщика). Без loading-тоста: загрузчик по центру тела модалки, футер отключён; успех закрывает окно с одним компактным уведомлением, ошибка оставляет окно и данные. Образец: `managed-posts-import-modal.tsx` (PR 795) и `reschedule-channel-posts-button.tsx`. Регрессионно проверить ожидание, ошибку и успех; приёмка на телефоне и десктопе локально, в проде только workspace Test.

## Промежуточная проверка — 2026-12-20

На проде health API и web: 9cddd5fc16885cb88495f2ecc705901e21231f0c содержит PR #857 и #836. Локально три теста окна импорта прошли; ручная проверка сценария на телефоне и десктопе не выполнена, планирование в окно публикаций не запускалось.

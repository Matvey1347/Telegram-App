---
id: 2172
title: Единый UX модалок Telegram: импорт постов, перенос, календарь и удаление
project: nexeloq
stage: 2
status: queued
order: 2172
depends: [2171]
links: задача 2171
origin: owner
estimate: 3
---
Продолжение 2171: применить примитивы задачи 210 к окнам импорта постов (`managed-posts-import-modal.tsx`, `managed-posts-import-source.tsx`), переноса расписания (`reschedule-channel-posts-button.tsx`), импорта календаря (`telegram-calendar-import-modal.tsx`) и удаления одного и выбранных постов (`create-telegram-post-deletion.ts`, `telegram-post-workspace.tsx`). Без loading-тоста: загрузчик по центру видимой области тела модалки, футер отключён; успех закрывает окно с одним компактным уведомлением, ошибка оставляет окно и данные. Многозапросные действия использовать с `useModalAction`. Для каждого окна регрессионно проверить ожидание, ошибку и успех; приёмка на телефоне и десктопе локально, в проде только workspace Test и очистка созданного. При необходимости снова разделить по лимиту размера PR.

---
id: 2173
title: Единый UX модалок Telegram: перенос расписания, календарь и удаление постов
project: nexeloq
stage: 2
status: queued
order: 2173
depends: [2172]
links: задача 2172
origin: owner
estimate: 3
---
Продолжение 2172: применить примитивы задачи 210 к окнам переноса расписания (`reschedule-channel-posts-button.tsx`), импорта календаря (`telegram-calendar-import-modal.tsx`) и удаления одного и выбранных постов (`create-telegram-post-deletion.ts`, `telegram-post-workspace.tsx`). Без loading-тоста: загрузчик по центру тела модалки, футер отключён; успех закрывает окно с одним компактным уведомлением, ошибка оставляет окно и данные. Многозапросные действия через `useModalAction`. Образец: `managed-posts-import-modal.tsx` (PR 795). Регрессионно проверить ожидание, ошибку и успех каждого окна; приёмка на телефоне и десктопе локально, в проде только workspace Test. Разделить по лимиту размера PR.

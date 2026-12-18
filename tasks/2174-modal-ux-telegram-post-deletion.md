---
id: 2174
title: Единый UX модалок Telegram: удаление одного и выбранных постов
project: nexeloq
stage: 2
status: accepting
order: 2174
depends: [2173]
links: задача 2173
origin: owner
estimate: 2
---
Продолжение 2173: применить примитивы задачи 210 (`useModalAction`, `Modal loading`) к удалению одного и выбранных постов (`create-telegram-post-deletion.ts`, `telegram-post-workspace.tsx`: сейчас прогресс-тост `setProgress`). Без loading-тоста: загрузчик по центру тела модалки, футер отключён; успех закрывает окно с одним компактным уведомлением, ошибка оставляет окно и данные. Образец: `managed-posts-import-modal.tsx` (PR 795) и `reschedule-channel-posts-button.tsx`. Регрессионно проверить ожидание, ошибку и успех; приёмка на телефоне и десктопе локально, в проде только workspace Test.

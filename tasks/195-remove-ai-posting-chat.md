---
id: 195
title: Удалить вкладку «Чат» в AI Posting и весь код под неё
project: nexeloq
stage: 2
status: in_progress
order: 195
depends: []
links: owner wish 2026-12-15; Публикации Telegram → AI Posting
origin: owner
estimate: 3
---
Владелец: подвкладка «Чат» (ideas, редактура, «Пробная публикация», вложения, голос) не нужна, настройка канала идёт через агента. Удаляем вкладку полностью: компоненты и тесты в apps/web, маршруты `telegram-channels/:id/ai-posting/chat*`, сервисы чата, типы в packages/shared. Общее (генератор с topicOverride для повтора упавших слотов, AI-gateway, категория расходов TELEGRAM_POSTING_PLAN, остальные вкладки AI Posting, публикационная часть) не трогаем. Таблицы чата в БД не дропаем (возможны данные прода), только перестаём использовать. Приёмка: на странице AI Posting нет вкладки «Чат», остальные вкладки открываются, `?aiPostingTab=chat` открывает Автопилот, запросы `/ai-posting/chat` дают 404.

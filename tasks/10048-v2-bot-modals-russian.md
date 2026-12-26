---
id: 10048
title: "Новый дизайн: окна действий бота и всплывающие сообщения на русском"
project: nexeloq
stage: 1
status: queued
order: 10048
depends: []
links:
origin: agent
estimate: 1
---
Найдено при проверке 9912 на проде 4be358ab5 (2026-12-26). На `/new/telegram-bots` при русском языке страница и меню
карточки русские, а окна из них английские: «Connect Telegram bot», «Update production runtime», «Connect local runtime»,
«Edit production Telegram profile», «Change bot app», «Delete bot data». Английские и всплывающие сообщения:
«Bot connected and channel access synced.», «Bot links and runtime status refreshed.».

Где: `telegram-bot-action-modals.tsx`, `telegram-bot-runtime-deletion-modal.tsx`, `telegram-bots-page.tsx`
в `apps/web/src/components/features/telegram/telegram-bots/`. Классику не менять.

## Приёмка

- `/new/telegram-bots`, русский: шесть окон выше и сообщения после подключения, проверки связи и удаления на русском.
- `/old/telegram-bots` прежний.
- В Test ботов нет: подключить резервного тестового бота, после проверки удалить его из приложения (в Telegram не удалять).

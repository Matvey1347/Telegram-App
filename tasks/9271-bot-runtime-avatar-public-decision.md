---
id: 9271
title: Доступ к аватару бота только для участников его workspace
project: nexeloq
stage: 1
status: in_progress
order: 6
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-tenant-isolation-tenant-bots.md; PR #1205
origin: agent
estimate: 2
---

# Доступ к аватару бота только для участников его workspace

## Решение владельца

Аватар приватный: доступ только авторизованным участникам соответствующего workspace; в приложении отображение сохраняется.

## Находка (условная, низкая)

GET `/api/telegram-bot-runtime-avatars/:runtimeId` (`telegram-bot-runtime-avatar.controller.ts:5–17`) без guard; `telegram-bot-profile.service.ts:110–124` выбирает изображение только по id без workspace. URL формируется в `telegram-bot-integration-view.service.ts:179–182`. Заголовок `public, max-age=31536000` намекает на намеренную публичность; если это продуктовый контракт — исключение, а не дыра. Возвращается только изображение.

## Решение

- Публично: зафиксировать контракт (ADR/комментарий в коде и docs), закрыть карточку без кода.
- Приватно: аутентификация и проверка workspace через bot relation, private/no-store, учесть клиентское использование.

## Тесты (если приватно)

Пользователь workspace A и неавторизованный запрос не получают аватар B, владелец B получает свой.

## Приёмка

Локально по выбранному решению. ≤300 строк.

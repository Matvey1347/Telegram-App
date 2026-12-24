---
id: 285
title: Аккаунт владельца самопроизвольно переключается на workspace Test
project: nexeloq
stage: 1
status: done
order: 285
depends: []
links: hotfix; system-bot
origin: owner
estimate: 1
---

Причина: веб на focus брал `connection.currentWorkspaceId` бота и переключал выбранный workspace;
повторное подключение (confirmLink) перезаписывало `currentWorkspaceId` выбранным в вебе (Test).

Решение: синхронизация только веб → бот; бот → веб удалён. `confirmLink` не меняет
`currentWorkspaceId` активного подключения, если workspace всё ещё доступен.

Данные на проде (выполнит координатор, не агент): вернуть `currentWorkspaceId` подключений владельца на Business:
`update "TelegramSystemBotConnection" set "currentWorkspaceId" = '<Business id>' where "userId" = '<owner id>';`

проверено: 2026-12-18 UTC, версия f847e70f9581 (содержит fef6db30f, PR #965), на проде открыт workspace Business владельца: после загрузки, события focus/visibilitychange и перехода /settings → /telegram-bots выбранный workspace остался Business (id cmptsyujx…), на Test не переключился; тестовых данных не создавалось. Не проверено: сценарий повторного подключения бота (confirmLink) — нужен Telegram-клиент, покрыт регрессионным тестом PR.

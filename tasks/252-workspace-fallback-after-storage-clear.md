---
id: 252
title: После очистки localStorage открывается тестовый workspace вместо рабочего
project: nexeloq
stage: 1
status: done
order: 252
depends: []
links: инцидент владельца 2026-12-17
origin: owner
estimate: 1
---
Выбранный workspace хранится только в localStorage `selected-workspace-id`. После очистки (перезапуск Telegram WebView) fallback брал `workspaces[0]`, а список упорядочен по возрасту членства, поэтому первым оказывался тестовый «Test». Решение без миграции: API списка workspace отдаёт `memberCount`, web-fallback (`pickDefaultWorkspaceId`) выбирает сначала workspace с ролью owner, затем с большим числом участников, при равенстве порядок списка. Выбор вручную и `switchWorkspace` не меняются.

Приёмка: очистить localStorage при списке [Test(1 участник), Business(3)] открывается Business; тест `default-workspace.test.ts`.

проверено: 2026-12-17 UTC, версия 920aa71f6cc7dd7e96f477f9eab7502db45f2104, деплой содержит 11e5fc7ef (#777, merge-base ok); pickDefaultWorkspaceId на кейсах теста [Test(1),Business(3)]→Business, owner-приоритет, ничья→первый: все три сходятся; app-shell.tsx использует функцию; вход в рабочий workspace на проде не выполнялся (тестовых данных не создавалось, чистить нечего)

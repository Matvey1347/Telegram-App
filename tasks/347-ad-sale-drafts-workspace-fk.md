---
id: 347
title: Черновики продаж: FK на workspace и очистка сирот (database-05)
project: nexeloq
stage: 1
origin: agent
status: done
order: 347
depends: [346]
links: аудит 2026-12-20: docs/audits/2026-12-20-database.md database-05
estimate: 3
---

# Черновики продаж: FK на workspace и очистка сирот (database-05)

## Находка

- database-05 (medium, data-integrity): `schema.prisma:2827-2836`, `workspaces.service.ts:353-362`, `telegram-ad-sales-drafts.service.ts:36-42`. `workspaceId` и автор без FK; удаление workspace оставляет строки с title и JSON payload.

## Что исправить

- Инвентаризировать сироты, согласовать очистку, добавить FK `workspaceId` с Cascade и проверить его отдельно после очистки; политику для удаления автора определить заранее. До 160 строк.

## Регрессионный тест

- Удаление одного из двух workspace оставляет черновики второго; неизвестный workspaceId отклоняется.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально сохранить черновик, удалить тестовый workspace: строки нет. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

Слито в [PR #1143](https://github.com/Matvey1347/Telegram-App/pull/1143) (60f3e9544). Архивация сирот с payload в `TelegramAdSaleDraftConflict` согласована. После деплоя проверяющий делает дымовую проверку (`/api/health`, приложение открывается).

проверено: 2026-12-22 UTC, версия d57997e733273d3bc6cef4639ed7ddbbe346a76f, health api/web = ok, SHA деплоя содержит коммит PR #1143 (60f3e9544), www.nexeloq.com открывается (200); прод-записей не создавалось, чистить нечего (локальная приёмка по сценарию в PR)

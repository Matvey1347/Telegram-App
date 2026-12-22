---
id: 348
title: Web: очистка кеша запросов при 401 и подтверждение разрушающих действий (frontend-07, frontend-04)
project: nexeloq
stage: 1
origin: agent
status: done
order: 348
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-frontend.md frontend-07, frontend-04
estimate: 2
---

# Web: очистка кеша запросов при 401 и подтверждение разрушающих действий (frontend-07, frontend-04)

## Находки

- frontend-07 (low, security): `apps/web/src/lib/http/api-client.ts:314-324` при 401 удаляет только токен, а `telegram-system-react-query-cache` (счета, промо, дашборд, участники, 24 часа) остаётся в `localStorage`; явный выход чистит (`app-shell.tsx:151-155`). Около 10 строк.

- frontend-04 (medium, data-integrity): удаление участника (`workspace-members-section.tsx:439-445`), сети каналов (`telegram-network-detail-workspace.tsx:120-126`), отключение аккаунта и группы уведомлений (`notification-settings-page.tsx:193-200,292-299`) выполняются по одному клику. Около 80 строк.

## Что исправить

- Вызвать `clearPersistedQueryCache()` в ветке 401; подключить существующий `components/ui/confirm-delete-modal.tsx` (31 использование) к четырём действиям, тексты ru/en. Мобильная вёрстка около 390 px.

## Регрессионный тест

- 401 очищает кеш; клик по пункту меню не вызывает мутацию до подтверждения, подтверждение вызывает.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально: имитировать 401 и убедиться, что ключ кеша удалён; в UI удалить участника тестового workspace только через подтверждение (390 px и десктоп). После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

проверено: 2026-12-22 UTC, версия web d57997e73 / api 083b9b4ae, код PR #1183 (ff50da340) входит в оба SHA (merge-base --is-ancestor), www.nexeloq.com и /login отвечают 200; записей на проде не создавалось, чистить нечего (дешёвая прод-проверка по сценарию приёмки).

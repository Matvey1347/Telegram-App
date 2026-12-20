---
id: 360
title: Публикация: классификация определённых отказов MTProto вместо UNKNOWN (telegram-publication-01)
project: nexeloq
stage: 1
origin: agent
status: queued
order: 360
depends: [359, 356]
links: аудит 2026-12-20: docs/audits/2026-12-20-telegram-publication.md telegram-publication-01
estimate: 4
---

# Публикация: классификация определённых отказов MTProto вместо UNKNOWN (telegram-publication-01)

## Находка

- telegram-publication-01 (high, correctness): `telegram-managed-post-send-journal.service.ts:227-245,473-486`, `telegram-managed-post-publisher.service.ts:420-435`, `telegram/shared/mtproto/telegram-mtproto-publish-post.ts:85-86,185-200`, `telegram-managed-post-publication.service.ts:241-249,349-356`. Любой сбой MTProto-отправки (нет прав, отозвана сессия, медиа не скачалось, FLOOD_WAIT, отмена до отправки) записывается как UNKNOWN; выхода из UNKNOWN нет ни у диспетчера, ни у ручной публикации: пост остаётся FAILED навсегда.

## Что исправить

- В `publishTelegramPost` отмечать момент первого вызова отправки; ошибки до него и RPC-отказы 400/403/420 отдавать как `explicitRejected` с кодом (420 с `retryAfterSeconds` из `getTelegramFloodWaitSeconds`). Сеть, таймаут и обрыв после начала отправки остаются UNKNOWN. Около 150 строк. Перед началом закрыть гипотезу H1 (умолчания FLOOD_WAIT библиотеки) из карточки гипотез.

## Регрессионный тест

- Отказ до отправки = REJECTED/BLOCKED; обрыв после начала = UNKNOWN; повтор после отказа не дублирует отправку.

## Публикационное ядро

Требует PUBLICATION_RELIABILITY gate: регрессии из `docs/telegram/PUBLICATION_RELIABILITY.md` (раздел Required regression gates: планировщик, due-предикат, сверка managed-постов, lifecycle ВП, журнал публикации, транспорт Telegram; сбой одного канала не блокирует другие; дедлайн-регрессии). Ожидание, задержка или общая очередь на линии публикации не добавляются, per-post claim остаётся атомарным. Не мержить в окнах ±30 минут от публикаций. Приоритет ниже обычных задач; зависит от предыдущего шага цепочки (поле depends).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально (транспорт замокан): отказ «нет прав» оставляет пост доступным для повтора, обрыв после начала отправки остаётся UNKNOWN. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

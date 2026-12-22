---
id: 362
title: Публикация: горизонт и интервалы проверок UNKNOWN LOCAL-постов (telegram-publication-07)
project: nexeloq
stage: 1
origin: agent
status: accepting
order: 362
depends: [361]
links: аудит 2026-12-20: docs/audits/2026-12-20-telegram-publication.md telegram-publication-07
estimate: 2
---

# Публикация: горизонт и интервалы проверок UNKNOWN LOCAL-постов (telegram-publication-07)

## Находка

- telegram-publication-07 (medium, performance): `telegram-managed-post-delivery-dispatcher.service.ts:171-194,295-301,220`, `telegram-managed-post-reconciliation.service.ts:202-205`. Пост с неразрешимой UNKNOWN проверяется каждые 5 минут бесконечно: 288 запусков в сутки, расход MTProto-бюджета, 25 таких постов занимают всю пачку `take: 25`. Противоречит `docs/runtime-cost-efficiency.md`.

## Что исправить

- После N попыток растягивать интервал до часов и прекращать автоматические проверки через 24 часа, оставляя сбой видимым. Около 40 строк.

## Регрессионный тест

- Интервалы и остановка по горизонту; свежие посты не вытесняются из пачки.

## Публикационное ядро

Требует PUBLICATION_RELIABILITY gate: регрессии из `docs/telegram/PUBLICATION_RELIABILITY.md` (раздел Required regression gates: планировщик, due-предикат, сверка managed-постов, lifecycle ВП, журнал публикации, транспорт Telegram; сбой одного канала не блокирует другие; дедлайн-регрессии). Ожидание, задержка или общая очередь на линии публикации не добавляются, per-post claim остаётся атомарным. Не мержить в окнах ±30 минут от публикаций. Приоритет ниже обычных задач; зависит от предыдущего шага цепочки (поле depends).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально с виртуальными часами: интервалы растут, через 24 часа проверки прекращаются, статус сбоя виден. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

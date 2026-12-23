---
id: 364
title: Публикация: проверка дублей учитывает FAILED-посты с ожидающим повтором (telegram-publication-10)
project: nexeloq
stage: 1
origin: agent
status: accepting
order: 364
depends: [363]
links: аудит 2026-12-20: docs/audits/2026-12-20-telegram-publication.md telegram-publication-10
estimate: 1
---

# Публикация: проверка дублей учитывает FAILED-посты с ожидающим повтором (telegram-publication-10)

## Находка

- telegram-publication-10 (low, data-integrity): `telegram-managed-post-schedule-admission.ts:122-135`. Сравнение только со `SCHEDULED` и `PUBLISHING`: пост A в `FAILED` с `deliveryNextAttemptAt` (после 429) и копия B на то же время выходят оба.

## Что исправить

- Учитывать `FAILED` с непустым `deliveryNextAttemptAt`. Около 10 строк.

## Регрессионный тест

- Копия поста при ожидающем повторе отклоняется, не затрагивая обычных FAILED без повтора.

## Публикационное ядро

Требует PUBLICATION_RELIABILITY gate: регрессии из `docs/telegram/PUBLICATION_RELIABILITY.md` (раздел Required regression gates: планировщик, due-предикат, сверка managed-постов, lifecycle ВП, журнал публикации, транспорт Telegram; сбой одного канала не блокирует другие; дедлайн-регрессии). Ожидание, задержка или общая очередь на линии публикации не добавляются, per-post claim остаётся атомарным. Не мержить в окнах ±30 минут от публикаций. Приоритет ниже обычных задач; зависит от предыдущего шага цепочки (поле depends).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально: создать FAILED-пост с повтором и запланировать копию на то же время: отказ. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

## Результат (2026-12-22)

- Проверка дублей учитывает `FAILED` с `deliveryNextAttemptAt`; линия доставки admission не вызывает.
- Локально на одноразовой БД `localhost:5433` через `persistLocalManagedPostSchedule` (без UI, отправки нет): с повтором `TELEGRAM_POST_SCHEDULE_DUPLICATE`, без повтора `SCHEDULED`; записи `ZZ-364-2026-12-22` и БД удалены.
- Осталось: дымовая проверка прода.

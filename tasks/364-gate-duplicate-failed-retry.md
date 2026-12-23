---
id: 364
title: Публикация: проверка дублей учитывает FAILED-посты с ожидающим повтором (telegram-publication-10)
project: nexeloq
stage: 1
origin: agent
status: done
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

проверено: 2026-12-23 01:21 UTC, версия 1465c0cefec05df1dc8bef7f28275b3df9a0820a (содержит 442f97040). Preflight: версия и 2 тестовых канала ok. Прод, workspace Test под Test Agent, канал «Test 2»: два одинаковых поста `ZZ-364-2026-12-23` на 2027-01-01 03:37 UTC; первый `SCHEDULED` (TELEGRAM_NATIVE), копия отклонена `TELEGRAM_POST_SCHEDULE_DUPLICATE`. Приложение открывается (Dashboard). Посты `cmxzg4om703yl0cp85w4dxqlb`, `cmxzg4qm103z20cp8nfg69zfa` возвращены/удалены (GET 404, по маркеру 0). Ветку `FAILED` с `deliveryNextAttemptAt` на проде вызвать обычными потоками нельзя (нужен 429): она подтверждена регрессионным тестом и локальной приёмкой выше.

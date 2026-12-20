---
id: 361
title: Публикация: освобождение ScheduleAdmission при определённом отказе (telegram-publication-04)
project: nexeloq
stage: 1
origin: agent
status: queued
order: 361
depends: [360]
links: аудит 2026-12-20: docs/audits/2026-12-20-telegram-publication.md telegram-publication-04
estimate: 3
---

# Публикация: освобождение ScheduleAdmission при определённом отказе (telegram-publication-04)

## Находка

- telegram-publication-04 (medium, correctness): `telegram-managed-post-publisher.service.ts:396-402,542-543,568-631`, `telegram-managed-post-schedule-admission.ts:85-103,143`, `schema.prisma:6488,6495`. Допуск остаётся при определённом отказе (срок вышел на `checkpoint`, `SCHEDULE_TOO_MUCH`, `MEDIA_INVALID`, отмена): повторное планирование отклоняется, строку поста нельзя удалить (`Restrict`).

## Что исправить

- Снимать допуск при определённом не-отправленном исходе (та же классификация, что в карточке классификации отказов); для неясного исхода дать владельцу действие «сверить очередь и снять допуск» через `getScheduledHistory`. Около 120 строк.

## Регрессионный тест

- Отказ до отправки освобождает допуск, таймаут удерживает; повторное планирование после `SCHEDULE_TOO_MUCH` проходит.

## Публикационное ядро

Требует PUBLICATION_RELIABILITY gate: регрессии из `docs/telegram/PUBLICATION_RELIABILITY.md` (раздел Required regression gates: планировщик, due-предикат, сверка managed-постов, lifecycle ВП, журнал публикации, транспорт Telegram; сбой одного канала не блокирует другие; дедлайн-регрессии). Ожидание, задержка или общая очередь на линии публикации не добавляются, per-post claim остаётся атомарным. Не мержить в окнах ±30 минут от публикаций. Приоритет ниже обычных задач; зависит от предыдущего шага цепочки (поле depends).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально (транспорт замокан): после `SCHEDULE_TOO_MUCH` повторное планирование того же поста принимается. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

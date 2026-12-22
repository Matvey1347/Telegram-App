---
id: 358
title: Публикация: подбор PUBLISHING без claim и мёртвый порог зависания (telegram-publication-02, -12)
project: nexeloq
stage: 1
origin: agent
status: done
order: 358
depends: [354]
links: аудит 2026-12-20: docs/audits/2026-12-20-telegram-publication.md telegram-publication-02, telegram-publication-12
estimate: 2
---

# Публикация: подбор PUBLISHING без claim и мёртвый порог зависания (telegram-publication-02, -12)

## Находка

- telegram-publication-02 (medium, correctness): `telegram-managed-post-delivery-dispatcher.service.ts:279-315,331-336,109-113`, `telegram-managed-post-reconciliation.service.ts:194-196,213-215`, `scheduled-tasks/due-task-schedule.ts:8,243-251`. Если в `catch` падает запись `FAILED`, а `finally` снимает claim, пост остаётся `PUBLISHING` с пустым claim и его не видит ни сверка, ни будильник; ВП вернёт полоса `mutual_promotion`, обычный LOCAL-пост и рекламу с кнопками не вернёт никто.

- telegram-publication-12 (low, dead-code): неиспользуемые `stalePublishingCutoff` и импорт `MANAGED_POST_LOCAL_PUBLISHING_STALE_MS` закрываются вместе.

## Что исправить

- В `finally` при несостоявшейся записи `FAILED` ставить `deliveryClaimExpiresAt = now` вместо обнуления, либо добавить в обе выборки `PUBLISHING` с пустым claim старше `MANAGED_POST_LOCAL_PUBLISHING_STALE_MS`. Около 40 строк.

## Регрессионный тест

- Сбой записи `FAILED`, затем следующий запуск подбирает пост; плюс весь набор из gate.

## Публикационное ядро

Требует PUBLICATION_RELIABILITY gate: регрессии из `docs/telegram/PUBLICATION_RELIABILITY.md` (раздел Required regression gates: планировщик, due-предикат, сверка managed-постов, lifecycle ВП, журнал публикации, транспорт Telegram; сбой одного канала не блокирует другие; дедлайн-регрессии). Ожидание, задержка или общая очередь на линии публикации не добавляются, per-post claim остаётся атомарным. Не мержить в окнах ±30 минут от публикаций. Приоритет ниже обычных задач; зависит от предыдущего шага цепочки (поле depends).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально (Telegram-отправка отключена): имитировать сбой записи FAILED на тестовом посте, следующий запуск подбирает его. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

## Итог

- Исправление влито в `main` как #1234 (5cb88f8af): при несостоявшейся записи `FAILED` `finally` ставит `deliveryClaimExpiresAt = now`, поэтому `publishDueLocallyScheduledManagedPosts` подбирает пост по ветке `PUBLISHING` + истёкший claim; мёртвые `stalePublishingCutoff` и импорт порога удалены (telegram-publication-02, -12).
- Регрессия: `telegram-managed-post-delivery-dispatcher.service.spec.ts` (сбой записи `FAILED` → claim истекает). Прогон 2026-12-21 на `main`: dispatcher, reconciliation, due-task-schedule, due-work-predicates: 4 набора, 66 тестов, зелёные.
- Прод: `/api/health` отвечает `ok`, `version` 4829d07 содержит 5cb88f8af; записей на проде не создавалось.

проверено: 2026-12-22 UTC, версия 8cdd58e34 (содержит 5cb88f8af), /api/health и /health ok, www.nexeloq.com открывается (200), мёртвые stalePublishingCutoff и импорт порога в коде отсутствуют; записей на проде не создавалось

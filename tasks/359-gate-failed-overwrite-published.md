---
id: 359
title: Публикация: запись FAILED не затирает PUBLISHED, 409 при чужом claim (telegram-publication-03)
project: nexeloq
stage: 1
origin: agent
status: done
order: 359
depends: [358]
links: аудит 2026-12-20: docs/audits/2026-12-20-telegram-publication.md telegram-publication-03
estimate: 2
---

# Публикация: запись FAILED не затирает PUBLISHED, 409 при чужом claim (telegram-publication-03)

## Находка

- telegram-publication-03 (medium, data-integrity): `telegram-managed-post-native-replacement.ts:264-286`, `telegram-managed-post-publisher.service.ts:607-622,116-134`, `telegram-managed-post-send-journal.service.ts:245`. Второй параллельный вызов (ручная публикация во время диспетчера, двойной клик) пишет `FAILED` без условия и затирает `PUBLISHED`: автоудаление по `deleteAt` и подтверждение доставки ВП ломаются. Двойной отправки нет.

## Что исправить

- В записи сбоя добавить `status: { not: 'PUBLISHED' }`; ручную публикацию при чужом живом claim отклонять 409 до любых записей. Около 40 строк.

## Регрессионный тест

- Два параллельных вызова: итог PUBLISHED, одна отправка; ручная публикация под живым claim получает 409.

## Публикационное ядро

Требует PUBLICATION_RELIABILITY gate: регрессии из `docs/telegram/PUBLICATION_RELIABILITY.md` (раздел Required regression gates: планировщик, due-предикат, сверка managed-постов, lifecycle ВП, журнал публикации, транспорт Telegram; сбой одного канала не блокирует другие; дедлайн-регрессии). Ожидание, задержка или общая очередь на линии публикации не добавляются, per-post claim остаётся атомарным. Не мержить в окнах ±30 минут от публикаций. Приоритет ниже обычных задач; зависит от предыдущего шага цепочки (поле depends).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально: два параллельных вызова публикации тестового поста при отключённой отправке; статус не регрессирует. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

проверено: 2026-12-22 13:09 UTC, версия API 4f68ad706e13aceef0de7afd8992a426e42984fe, web bdc132738dda452cbe3bf234105eeddecaddbf92 (обе содержат 4f04cb40f, #1326). Локально на PostgreSQL localhost:5433 (временная БД v359_verify, после прогона удалена): journal integration (поздний сбой параллельного вызова не затирает PUBLISHED, два диспетчера дают одну отправку), failure-guard, publication.service (409 под чужим claim), native-replacement: 73/73. Прод: preflight ok (2 тестовых канала), страница входа www.nexeloq.com открывается, API-вход Test Agent и /auth/me: 201/200, workspace Test. Записей и отправок на проде не было.

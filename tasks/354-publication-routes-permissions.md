---
id: 354
title: Публикационные маршруты: права posts.publish, posts.schedule и роль владельца (telegram-publication-05)
project: nexeloq
stage: 1
origin: agent
status: done
order: 354
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-telegram-publication.md telegram-publication-05
estimate: 2
---

# Публикационные маршруты: права posts.publish, posts.schedule и роль владельца (telegram-publication-05)

## Находка

- telegram-publication-05 (medium, security): `telegram-post-batches.controller.ts:60-65,121-127` (dispatch требует `posts.create`/`posts.editAny`, одиночная публикация требует `posts.publish`), `telegram-managed-post-recovery.controller.ts:40-52` (`reset-scheduled-to-drafts` без проверки, сосед `reschedule-all` требует `posts.schedule`), `telegram-production-recovery-transport.controller.ts:72-98` (любой участник читает профиль MTProto-аккаунта, очередь и историю; `operator-send` требует владельца).

## Что исправить

- `posts.publish` на оба dispatch, `posts.schedule` на `reset-scheduled-to-drafts`, роль владельца на `recovery-transport`. До 40 строк плюс тесты. Только HTTP-вход: claims и транспорт не затронуты, gate не нужен; прогнать тесты пакетов публикации.

## Регрессионный тест

- 403 для роли без нужного права на каждом из маршрутов; роль с правом проходит.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально: пользователь с DENY на `posts.publish` и с `posts.create` получает 403 на dispatch пакетов; владелец проходит. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

## Результат

- PR #1189. Локальная приёмка (2026-12-20, одноразовая БД `e2e_zz354_20261220` на Docker PostgreSQL `localhost:5433`, API на :4354, маркер `ZZ-354-20261220`): участник с DENY `posts.publish` и `posts.create` получает 403 на оба dispatch и на `recovery-transport`; участник с DENY `posts.schedule` получает 403 на `reset-scheduled-to-drafts` и `recovery-transport`; владелец проходит везде. Созданные workspace, роли и пользователи удалены, БД снесена, отсутствие проверено.
- После мержа: проверка `version` из `/api/health` и открытия приложения (дымовая проверка прода), `done` ставит проверяющий.
- ID созданных записей (все удалены, проверено: workspaces 0, пользователей с маркером 0): workspace владельца `7596469f-733c-424c-96b4-27d2177e3773`, роль DENY `posts.publish` `cmxwfkc7i0000cmyfuf4n10pw`, участник `cmxwfkc7o0002cmyf5pww0llm`, workspace участников `4270e679-1d3f-486e-bd43-bcb372ccbe66` и `4bd8601e-b545-4c2c-adba-2adf177527e9`; роль DENY `posts.schedule` и её участник созданы в workspace владельца и удалены каскадом. Реальные HTTP-вызовы с JWT к API этого PR (не моки).
- проверено: 2026-12-22 14:25 UTC, версия `18448938c783d2d5d5ca1d89c448a97c77c08a6a` (API и web, содержит `aa936211c` из PR #1189). Preflight (`--required-channels 2`) ok. Под Test Agent в workspace Test: приложение открывается после входа (Dashboard); `recovery-transport` и `dispatch` пакета с несуществующими ID проходят проверку прав и отвечают 404 (API возвращает роль Test Agent в Test: `owner`, поэтому 403 на проде не проверялся, он покрыт локальной приёмкой и тестами). Записей на проде не создавалось.

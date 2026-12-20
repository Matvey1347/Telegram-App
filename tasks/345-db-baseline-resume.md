---
id: 345
title: Деплой: возобновление чистой установки БД после прерывания (database-02)
project: nexeloq
stage: 1
origin: agent
status: accepting
order: 345
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-database.md database-02
estimate: 4
---

# Деплой: возобновление чистой установки БД после прерывания (database-02)

## Находка

- database-02 (medium, correctness): `apps/api/prisma/migrations/20260814000001_enable_finance_for_business_workspace/migration.sql:1-18`, `apps/api/scripts/prisma-reconcile-baseline.mjs:14-18,286-302,340-346`, `.github/workflows/ci.yml:166-169`, `docs/database-baseline-rollout.md:49-59`. Остановка между строками 294 и 299 теряет пропуск миграции; повторный запуск выходит раньше и deploy падает на FK (SQLSTATE 23503).

## Что исправить

- Возобновление по явному признаку начатой чистой установки, проверка под имеющейся блокировкой до раннего выхода. Не подставлять фиктивный workspace, не менять исторический SQL, не снимать FK, не отмечать миграцию применённой без доказательства. До 240 строк.

## Регрессионный тест

- Прерывание между resolve, второй запуск, status/diff и контрольная база с реальным целевым workspace.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально на одноразовой пустой БД прервать установку между resolve, повторить: схема соответствует, `status` чистый. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

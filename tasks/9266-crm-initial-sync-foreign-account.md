---
id: 9266
title: Tenant isolation CRM P1: initial-sync пишет sync state чужого аккаунта
project: nexeloq
stage: 1
status: done
order: 1
depends: []
links: Исправлено в [PR #1156](https://github.com/Matvey1347/Telegram-App/pull/1156) · 5cd129041 · аудит 2026-12-20: docs/audits/2026-12-20-tenant-isolation-tenant-crm.md (ДЫРА P1); высокий приоритет
origin: agent
estimate: 3
---

# Tenant isolation CRM P1: initial-sync пишет sync state чужого аккаунта

## Находка (P1)

POST `/telegram-crm/accounts/:accountId/initial-sync` (`telegram-crm-runtime.controller.ts:40–45`): `execute` в `telegram-crm-initial-sync.service.ts:153–179` делает upsert sync state по одному `mtprotoAccountId` до проверки принадлежности аккаунта workspace (проверка в `withCrmAccountHandle`, `telegram-crm-runtime-operations.ts:22–25`, позже). Пользователь с `adSales.crm.editAny` своего workspace переводит sync state чужого аккаунта в `SYNCING`/`IN_PROGRESS` и стирает ошибки.

## Что исправить

- Проверить, что аккаунт принадлежит workspace вызывающего, до любой записи.
- Включить `workspaceId` в условие записи/upsert sync state.

## Тесты

Регрессия (два workspace): вызов endpoint с id чужого аккаунта → отказ, чужой sync state полностью не изменён; свой аккаунт работает как раньше.

## Приёмка

Локально: чужой accountId даёт отказ без побочных записей, свой initial-sync проходит. Объём ≤300 строк. Публикационную линию не трогать.

## Локальная приёмка 2026-12-20

В изолированной PostgreSQL вызов syncAccount для чужого аккаунта вернул 404. Строка состояния, включая ошибки и курсор, не изменилась. Свой аккаунт прошёл создание и повторную синхронизацию до COMPLETED. Авторизация и Telegram имитированы. Данные ZZ-9266-20261220-1 и ZZ-9266-20261220-2 удалены, остаток проверен. Jest 20/20, CI 7/7. Прод проверяет отдельный агент.

проверено: 2026-12-21 UTC, версия 026bc445ec6cb286377bdb74cd609dde1f6b4b3f, прод workspace Test под Test Agent: initial-sync и sync-state по чужому/несуществующему accountId дают 404 «Telegram user account not found» без записи состояния; проверка принадлежности идёт до записи. Реальный чужой id из Business не использовался (нет доступа к БД). Тестовых данных не создавалось. Побочный эффект: у @tgManage770 в Test CRM-синхронизация отключена, initial-sync вернул 400, состояние стало FAILED (было COMPLETED/IDLE).

---
id: 9266
title: Tenant isolation CRM P1: initial-sync пишет sync state чужого аккаунта
project: nexeloq
stage: 1
status: queued
order: 1
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-tenant-isolation-tenant-crm.md (ДЫРА P1); высокий приоритет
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

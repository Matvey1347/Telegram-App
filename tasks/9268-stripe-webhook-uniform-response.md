---
id: 9268
title: Tenant isolation: Stripe webhook раскрывает наличие конфигурации по configId
project: nexeloq
stage: 1
status: in_progress
order: 3
depends: []
links: https://github.com/Matvey1347/Telegram-App/issues/1155 аудит 2026-12-20: docs/audits/2026-12-20-tenant-isolation-tenant-bots.md (низкая)
origin: agent
estimate: 2
---

# Tenant isolation: Stripe webhook раскрывает наличие конфигурации по configId

## Находка (низкая)

`stripe-webhook.controller.ts:9–14` принимает произвольный `configId`; до проверки подписи `stripe-webhook.service.ts:66–76` отвечает NotFound для отсутствующей/незавершённой конфигурации, `:90–99` — BadRequest при неверной подписи для настроенной. По различию ответов можно узнать о конфигурации другого workspace. Ключи и поля не утекают.

## Что исправить

Одинаковый внешний ответ (статус и тело) до успешной аутентификации.

## Тесты

Регрессия: отсутствующий и существующий чужой configId с неверной подписью дают одинаковые статус и тело.

## Приёмка

Локально: оба случая неразличимы; валидное событие обрабатывается как раньше. ≤300 строк.

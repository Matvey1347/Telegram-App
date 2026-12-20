---
id: 9270
title: Tenant isolation: webhook бота раскрывает наличие и состояние runtime
project: nexeloq
stage: 1
status: queued
order: 5
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-tenant-isolation-tenant-bots.md (низкая)
origin: agent
estimate: 2
---

# Tenant isolation: webhook бота раскрывает наличие и состояние runtime

## Находка (низкая)

`telegram-bot-runtime.controller.ts:29–35` принимает произвольный runtime id; `telegram-bot-webhook-dispatch.ts:43–45,155–170` возвращает NotFound для отсутствующего runtime и Forbidden с разными сообщениями для неактивного и активного с неверным секретом. Можно узнать наличие и состояние runtime другого workspace. Токены и поля не возвращаются.

## Что исправить

Единый внешний ответ до аутентификации секрета. Не менять путь доставки валидных апдейтов (публикационная линия).

## Тесты

Регрессия: отсутствующий, неактивный и активный чужой runtime с неверным секретом дают одинаковые статус и тело.

## Приёмка

Локально: три случая неразличимы; валидный webhook работает как раньше. ≤300 строк.

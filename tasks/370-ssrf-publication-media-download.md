---
id: 370
title: SSRF при скачивании медиа публикации (security-02)
project: nexeloq
stage: 1
origin: agent
status: done
order: 370
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-security-controls.md SECURITY-02 (high)
estimate: 4
---

# SSRF при скачивании медиа публикации (security-02)

## Находка

- SECURITY-02 (high, security): `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-media-storage.service.ts:99,125` принимает media URL и проверяет только схему HTTP(S); `apps/api/src/telegram/shared/mtproto/telegram-mtproto-publish-post.ts:185` передаёт его загрузчику; `telegram-mtproto-publish-image.ts:119,177` запрашивает адрес без проверки конечного хоста и DNS, fetch следует перенаправлениям. Управляемый пользователем URL даёт серверный запрос во внутреннюю сеть.

## Что исправить

- Переиспользовать готовую безопасную загрузку из AI Posting (`telegram-ai-posting-source.service.ts:651-709`: HTTPS, без учётных данных в URL, проверка каждого адреса DNS, соединение привязано к выбранному адресу, повторная проверка при каждом redirect), вынести в общий хелпер в `telegram/shared` и подключить к двум загрузчикам и `media-storage.service.ts`. Допустимые источники (CDN, B2) не ломаются; без новых задержек, очередей и глобальных блокировок.

## Регрессионный тест

- Отклоняются loopback, приватные и link-local IPv4/IPv6, redirect на приватный адрес (второй запрос не уходит), DNS rebinding (адрес меняется между проверкой и соединением); допустимый публичный CDN проходит. Существующие регрессии публикации зелёные.

## Публикационное ядро

Требует PUBLICATION_RELIABILITY gate: регрессии из `docs/telegram/PUBLICATION_RELIABILITY.md` (раздел Required regression gates: планировщик, due-предикат, сверка managed-постов, lifecycle ВП, журнал публикации, транспорт Telegram; сбой одного канала не блокирует другие; дедлайн-регрессии). Ожидание, задержка или общая очередь на линии публикации не добавляются, per-post claim остаётся атомарным. Не мержить в окнах ±30 минут от публикаций.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально: загрузка медиа по URL на 127.0.0.1 и на мок-хост с redirect на приватный адрес отклоняется с понятной ошибкой, публичное изображение публикуется в тестовом режиме без отправки. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

проверено: 2026-12-22 UTC, версия ff5527657453e9616985348b81d10397c328a193 (API health, содержит коммит 5d8b7105b), preflight --required-channels 2 ok, www.nexeloq.com открывается (200); тестовых данных на проде не создавалось

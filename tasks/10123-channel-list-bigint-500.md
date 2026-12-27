---
id: 10123
title: Список каналов отдаёт 500 после первого сбора вступлений
project: nexeloq
stage: 1
status: in_progress
order: 10123
depends: []
origin: owner
estimate: 1
---

## Причина

Первый `telegram.invite_links.sync` 2026-12-26 заполнил `TelegramChannel.inviteMembershipLastEventId` (BigInt).
`GET /api/telegram-channels` отдаёт строку канала целиком, `JSON.stringify` на BigInt падает.

## Приёмка

- Прод: `GET /api/telegram-channels` отвечает 200, страница каналов открывается.

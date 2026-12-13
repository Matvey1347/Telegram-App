---
id: 4
title: Ссылки кампаний
project: nexeloq
stage: 1
status: accepting
order: 40
depends: [0]
links: issue #18, PR #14, #50
estimate: 3
---
Переоткрыта 2026-12-11 по новому доказательству владельца: ссылка, созданная в Telegram специально под кампанию,
не добавляется — POST /api/telegram-channels/<id>/invite-links/register отвечает 400, хотя ссылка есть у канала и
владелец канала подключён. Срочно: воспроизвести на тестовом канале, исправить, регрессионный тест. docs/ROADMAP.md, раздел 4.

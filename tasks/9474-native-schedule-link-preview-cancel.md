---
id: 9474
title: "Отложенный пост со ссылкой нельзя отменить и удалить (превью считается медиа)"
project: nexeloq
stage: 1
status: accepting
order: 9474
depends: []
links: найдено при проверке задачи 296; docs/telegram/PUBLICATION_RELIABILITY.md
origin: agent
estimate: 2
---
Найдено на проде 2026-12-22 (деплой API `a3dade27`), workspace Test, канал «Test 2».

Воспроизведение: запланировать ВП с постом, в тексте которого есть ссылка `https://t.me/+…`, без медиа (нативное расписание MTProto), затем удалить. `DELETE /cross-promotion-plans/:id` отвечает 409 `CROSS_PROMOTION_REMOVAL_UNCONFIRMED`; `delete-batch` — «The original Telegram schedule could not be verified»; `DELETE …/managed-posts/:postId` — 500. Синхронизация пишет «Telegram media changed». После удаления ссылки редактированием пост и план удаляются.

Вероятная причина (по коду, тестом не доказана): `telegram-mtproto-publication-transport.ts` и `telegram-mtproto-channel-history.ts` задают `hasMedia: Boolean(message.media)`, куда попадает превью ссылки (`MessageMediaWebPage`), а `nativeScheduleContentMatches` ждёт ноль медиа.

## Нужно

- Превью ссылки не считать медиа при сверке расписания и синхронизации.
- Отказ удаления одного поста — понятная ошибка, а не 500.
- Регрессионный тест; прогнать регрессии публикаций.

## Приёмка

В Test запланировать пост со ссылкой без медиа, синхронизировать (без пометки о смене медиа) и удалить; в расписании Telegram его нет.

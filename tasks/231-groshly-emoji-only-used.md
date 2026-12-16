---
id: 231
title: "Groshly: оставить в наборе эмодзи только используемые глифы"
project: groshly
stage: 1
status: done
order: 6
depends: [230]
links: owner wish 2026-12-16; задача 132 (требовала 40+, владелец передумал); стиль docs/design-system/EMOJI_STYLE.md
origin: owner
estimate: 3
---
В наборе Groshly (`groshly_emoji_v1_by_nexeloq_bot`) 58 глифов, большая часть не используется. Инвентаризация `rg` по `products/finance/bot/*` и связанному коду: оставить только смыслы, которые реально попадают в сообщения бота Groshly (порядка десятка), перерисовать их в чистом контурном стиле `EMOJI_STYLE.md` в зелёной гамме Groshly (`docs/design-system/BRAND_GUIDE.md`, иконка приложения). Остальные удалить из набора, из `products/finance/api/catalog/groshly-emoji-set.ts`, из `products/finance/assets/emoji/*` и тестов. Границы продуктов: никакого импорта кода Nexeloq, только общий стиль-документ.

Новый набор `groshly_emoji_v2_by_nexeloq_bot` через Bot API (токен внутри процесса), код переводится на него; старый `groshly_emoji_v1_by_nexeloq_bot` удаляется только после приёмки.

Приёмка: тестовым админом Groshly из `.env.users` (не личный аккаунт владельца) получить сообщения бота с каждым оставшимся глифом: эмодзи видны, фолбэк работает; тестовые данные удалены; затем `deleteStickerSet` старого набора.

Статус 2026-12-16: оставлено 13 глифов (дефолтные иконки счетов и категорий, единственное, что попадает в сообщения Groshly). Набор `groshly_emoji_v2_by_nexeloq_bot` опубликован; проверка в личном чате тестового аккаунта @tgManage770: 13 сущностей custom_emoji приняты, фолбэк читается, сообщения 1116/1117 удалены и проверены.

Проверено 2026-12-16: #626 влит и на проде. 13/13 id `groshly_emoji_v2_by_nexeloq_bot` разрешаются через getCustomEmojiStickers. Перед удалением старого набора проверены все текстовые и JSON-колонки прод-БД (1874): ссылок на 58 id `groshly_emoji_v1_by_nexeloq_bot` нет. `groshly_emoji_v1_by_nexeloq_bot` удалён (deleteStickerSet ok, затем getStickerSet: STICKERSET_INVALID).
проверено: 2026-12-16 UTC, версия api 6634f437 (содержит коммит PR #626 efe44edb), `groshly_emoji_v2_by_nexeloq_bot` открывается публично (t.me/addemoji), `groshly_emoji_v1_by_nexeloq_bot` не существует; в `products/finance/assets/emoji` 13 svg; тестовые данные проверяющим не создавались (сообщения 1116/1117 удалены исполнителем).

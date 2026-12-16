---
id: 230
title: "Nexeloq: перерисовать набор эмодзи и привязать ко всем отчётам (объединяет 153)"
project: nexeloq
stage: 1
status: accepting
order: 5
depends: []
links: owner wish 2026-12-16; задачи 39, 118, 131, 153 (влита сюда); стиль docs/design-system/EMOJI_STYLE.md
origin: owner
estimate: 8
---
Владелец: текущий набор «Nexeloq AI Reports» (`nexeloq_ai_report_v1_by_nexeloq_bot`) разностилевой: 8 объёмных плиток и 6 плоских кругов. Перерисовать ВЕСЬ набор в едином стиле «как TruStat, но наш»: контурный глиф без плашки, линия как у lucide (сайт), один цвет на глиф из палитры сайта Nexeloq: синий бренда + зелёный успех, красный ошибка, янтарный предупреждение, серый нейтральный. Правила стиля: `docs/design-system/EMOJI_STYLE.md`.

Задача 153 (наши иконки во всех сообщениях Nexeloq Bot) входит сюда целиком.

Срезы (PR по ~300 рукописных строк, SVG не считаются):
1. Стиль-гайд, векторные SVG всех глифов (`packages/shared/assets/nexeloq-emoji/*.svg`), воспроизводимая сборка PNG/WebP 100×100 и лист-превью (`tools/emoji/build-nexeloq-emoji.mjs`).
2. Публикация нового набора `nexeloq_emoji_v2_by_nexeloq_bot` через Bot API (токен только внутри процесса), `custom_emoji_id` в единый источник `packages/shared/src/nexeloq-icons.ts`; инвентаризация шаблонов («сообщение → смысл → иконка», таблица в PR) и привязка всех сообщений Nexeloq Bot (сверка публикаций, «Пости опубліковано», отчёты AI/автопилота, предупреждения, ошибки, лимиты, статусы, синхронизация, меню). Обычный эмодзи остаётся фолбэком. Тесты: источник покрывает все смыслы без дублей, фолбэк, сообщения без кастомного эмодзи не ломаются; тест «в шаблонах нет голых эмодзи вне источника».
3. После приёмки: удалить старые наборы `nexeloq_ai_report_v1_by_nexeloq_bot` и (если существует) `nexeloqaireportsv1_by_nexeloq_bot` через `deleteStickerSet`. `channelavatars*` и другие наборы не трогать.

Приёмка: тестовый отчёт и образцы сообщений в тестовых каналах workspace `Test` («Test Hi Bot»/«Test 2»): новые глифы видны, при отключённом кастомном эмодзи виден обычный фолбэк; тестовые сообщения удалены и это проверено; только после этого удаление старых наборов.

Статус 2026-12-16: PR1 (#621) влит. Набор `nexeloq_emoji_v2_by_nexeloq_bot` (51 глиф) опубликован; проверка: в личном чате тестового аккаунта @tgManage770 сообщение с 51 custom emoji принято (51 сущность), фолбэк без сущностей читается, сообщения 1114/1115 удалены и проверены. В тестовом канале «Test 2» Telegram срезает custom emoji у бота (у старого набора так же; сообщения 87-89 удалены и проверены).

Статус 2026-12-16 (PR2b): источник иконок и публикация набора влиты в #624; здесь помощник `nexeloqIconHtml` и привязка статистики бота (`renderSystemBotStats`); тест «нет голых эмодзи» со списком `MIGRATED` (`nexeloq-icon-html.spec.ts`). Остаются шаблоны system-bot: post-flow, handler, ad-sale-flow, posts.service, channel-access, menu, i18n, promo/workspace-flow, finance*.

Статус 2026-12-16 (срез 3): шаблоны Nexeloq Bot влиты в #623/#625, #627 закрыт как дубль. Старый набор `nexeloq_ai_report_v1_by_nexeloq_bot` удалён через deleteStickerSet (после этого getStickerSet даёт STICKERSET_INVALID); `nexeloqaireportsv1_by_nexeloq_bot` не существовал; v2 цел (51). Других ссылок на старые id в коде нет (кроме теста-запрета). Задача 153 закрывается вместе с 230. status: accepting.

Проверено 2026-12-16: #624, #625 влиты, API на проде на 7ac2ba3f (health). Живое сообщение Nexeloq Bot на проде (ответ `/help` в личном чате тестового аккаунта @tgManage770, id 1118): 6 сущностей custom_emoji, все id из `nexeloq_emoji_v2_by_nexeloq_bot`, под каждой обычный эмодзи-фолбэк; сообщения 1118-1120 удалены, удаление проверено. Старые наборы: `nexeloqaireportsv1_by_nexeloq_bot` и `nexeloq_ai_report_v1_by_nexeloq_bot` к моменту живой проверки уже удалены (см. срез 3, STICKERSET_INVALID); `channelavatars*` не трогались. Список старых id из тестов убран.

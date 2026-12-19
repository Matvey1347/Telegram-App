---
id: 286
title: ВП: добавить партнёр-пост в идущий ВП через форму (Add partner post → Update) всегда работает
project: nexeloq
stage: 1
status: done
order: 286
depends: [280]
links: hotfix; cross-promotion-plans; критично, владелец трижды получил новую ошибку
origin: owner
estimate: 3
---

# ВП: «Add partner post → Update» в идущем ВП

Владелец 2026-12-18: добавить второй пост к ВП не даёт, каждый раз новая ошибка; последний раз красный тост с сырым ключом `telegramPosts.errors.crossPromotionUnsentSlot…`.

## Причина (найдена по логам прода и воспроизведена в UI)

1. **Два пути сохранения.** R280 исправил только форму на странице ВП (`cross-promotion-plans-page.tsx`), а ВП из календаря открывает другой редактор (`publication-calendar-event-editor.tsx`), который для идущего ВП всегда шлёт `PATCH :id` (сохранение «только в базу»). Гард `checkHistoricalSave` отказывает на новом будущем слоте (по логам: `PATCH /cross-promotion-plans/<id>` → 400 в 10:41Z и 18:40Z, на `added-placements` владелец не попадал ни разу). Решение маршрута принимал клиент (по своим часам и копии ВП), любая рассинхронизация давала отказ.
2. **Сырой ключ в тосте.** Тексты `telegramPosts.errors.*` лежали в неймспейсе `telegram/posts/common`, который грузится только на страницах `/telegram-posts`; на странице ВП (`/ad-campaigns`) `t(key)` возвращал сам ключ.
3. Коды ошибок ВП (`CROSS_PROMOTION_*`) не имели переводов вообще.

## Решение

- API: `PATCH :id` (`updateCompleted`) теперь идёт через `CrossPromotionPlanSchedulingService.addPlacements`: новый будущий партнёр-пост создаётся и планируется в Telegram тем же вызовом (право `posts.schedule` проверяется только если планируется пост), без новых будущих слотов — прежнее сохранение. `:id/added-placements` остаётся для открытых старых вкладок. Состояние плана: добавление принимают SCHEDULED/ACTIVE/COMPLETED со стартовавшим первым постом, иначе отказ называет своё состояние. Занятый план отдаёт 409 `CROSS_PROMOTION_PLAN_HELD` (было 400 «already being changed»).
- Веб: страница ВП всегда шлёт `PATCH :id`; клиентский выбор маршрута (`addsUnsentPublication`) удалён.
- i18n: все `telegramPosts.errors.*` переехали в `common` (грузится везде); добавлены переводы en/ru для всех кодов `CROSS_PROMOTION_*`, которые отдаёт API; тест `error-codes-catalog.test.ts` сверяет коды API с переводами во всех локалях и с неймспейсами страницы `/ad-campaigns`.
- Публикационная линия (планировщик, транспорт, per-post claims) не менялась.

## Сценарий приёмки (прод, workspace Test, Test Agent, настоящий клик в UI)

1. ВП с одним опубликованным и одним будущим слотом открыть и из календаря, и из списка ВП.
2. Add partner post, время в будущем, Update: пост создан и запланирован, опубликованный и прежний будущий слоты не изменились, красных тостов нет.
3. Двойной клик Update: один пост, повторный запрос получает «ВП сейчас изменяется».
4. Перенос неотправленного слота даёт понятный текст на языке интерфейса, без ключей и кодов.

проверено: 2026-12-18 UTC, api и web версия e994ef7 (PR #981), workspace Test под Test Agent, каналы Test 2 и Test Hi Bot, маркер ZZ-286-20261218, настоящие клики в UI (Playwright + Chrome), ВП ACTIVE с опубликованным слотом. Страница ВП: Add partner post (+75 мин) → Update: `PATCH :id` 200, 2 managed-поста SCHEDULED, без тостов и ключей. Календарь (создан publication schedule в Test, назначен Test 2): VP-событие → Add partner post → Update: `PATCH :id` 200, публикация добавлена. Двойной клик Update: один запрос, одна публикация. Два поста за один Update: 200, оба запланированы. Перенос неотправленного слота: 400 `CROSS_PROMOTION_UNSENT_SLOT_CHANGE` с понятным текстом, план не тронут. Тот же канал, время и текст: 400 «An identical post is already scheduled for this channel and time.» с кодом `TELEGRAM_POST_PUBLISH_FAILED` (разделено на свои коды в PR #983, задача 288). Источник текста «время занято» по логам не подтверждён; вероятный — этот ответ о дубликате. Очистка: ВП @zz286two, publication schedule и назначение канала удалены через приложение (ВП и его посты в базе отсутствуют). Остаются как улика для задачи 291: ВП cps4033cb8025411e27e3ace0 и его пост cmxtcvora00eo0cqslsvfl51j (native-расписание без message ids, удаление ВП даёт 409 «Telegram could not confirm removal of all linked posts»); их не удалять до 291.

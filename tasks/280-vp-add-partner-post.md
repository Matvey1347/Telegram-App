---
id: 280
title: ВП: добавление партнёр-поста в уже идущий ВП (хотфикс)
project: nexeloq
stage: 1
status: done
order: 280
depends: []
links: hotfix; cross-promotion-plans; Task 27 срез 7в
origin: owner
estimate: 2
---

# ВП: нельзя добавить партнёр-пост в идущий ВП

Владелец 2026-12-18: в окне редактирования ВП (первое размещение уже вышло) добавил партнёр-пост, при сохранении «A publication that has not been sent yet cannot be moved, removed or added here» и «Request failed with status code 400».

Причина: веб считает любой стартовавший ВП «историческим» и сохраняет его только в базу (`PATCH :id`, `updateCompleted`), а гард `checkHistoricalSave` (защита от рассинхронизации с Telegram) отказывает на новом будущем слоте.

## Решение

- API: `POST :id/added-placements` (`CrossPromotionPlanSchedulingService.addPlacements`): для добавленных будущих слотов штатным путём `schedulePosts` создаёт и планирует посты в Telegram, затем `updateCompleted` записывает слоты и ссылки. Опубликованные и уже запланированные слоты не трогаются; при сбое созданные посты откатываются.
- Гард остаётся: новый будущий слот пропускается только если для него уже запланирован пост; перенос и удаление неотправленных по-прежнему отказ.
- Веб: `addsUnsentPublication` выбирает новый маршрут. Отказ гарда имеет код `CROSS_PROMOTION_UNSENT_SLOT_CHANGE`, текст ru/en без кода и Correlation ID в тосте; в форме показывается текст сервера вместо «Request failed with status code 400».
- Публикационная линия (планировщик, транспорт, claims) не менялась.

## Сценарий приёмки

1. ВП со стартовавшим первым размещением и одним будущим. Добавить партнёр-пост на будущее время, сохранить.
2. Сохранение проходит, новый пост запланирован в Telegram, опубликованный и прежний будущий слот не изменились.
3. Попытка перенести неотправленный слот этим сохранением даёт понятный текст, без кода и Correlation ID.

Регрессии: `cross-promotion-unsent-slot-guard.spec.ts`, `cross-promotion-plan-scheduling.service.spec.ts`, `cross-promotion-plan-save-mode.test.ts`, `toast-provider.test.tsx`.

проверено: 2026-12-18 UTC, версия 827bc3260 (PR #946), workspace Test под Test Agent, канал Test Hi Bot, маркер ZZ-280-20261218. ВП с первым слотом (опубликован, сообщение Telegram 3) и вторым будущим (запланирован); `POST :id/added-placements` с третьим будущим партнёр-постом: 201, новый пост запланирован в Telegram (сообщение 4), опубликованный и второй слот не изменились; два параллельных запроса (двойной клик): один 201, второй 400 «already being changed», постов с маркером ровно 3, дубля нет; перенос неотправленного слота обычным `PATCH :id` даёт 400 с кодом `CROSS_PROMOTION_UNSENT_SLOT_CHANGE` и понятным текстом. Очистка: ВП (cpse57113ec8f8c034c3490ba) удалён через приложение, посты cmxsyq4vd000i0cpft8jrk0a3, cmxsyqaoh000m0cpfb86fg8z1, cmxsyunqz000n0cqyouers7wx — 404, поиск по маркеру пуст, удаление подтверждено Telegram (иначе ВП остался бы). В Business ничего не создавалось. Через UI (кнопка Add promo placement) не прогонялось: проверен тот же API-маршрут, который выбирает веб.

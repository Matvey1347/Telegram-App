---
id: 165
title: Убрать подвкладку «For Test» и флаг isTest каналов из продукта
project: nexeloq
stage: 1
status: in_progress
order: 0
depends: [158]
links: слова владельца 2026-12-15; задача 158 (тестовый workspace Test, удаление Test/Test 2 из Business); задачи 88, 101, 104 (прежние правила isTest)
origin: owner
estimate: 3
---
Владелец 2026-12-15: подвкладка «For Test (N)» во вкладке Telegram → Channels больше не нужна. Тесты идут в отдельном workspace `Test` (задача 158), в главном workspace тестовых каналов быть не должно. Продукт перестаёт читать и писать `TelegramChannel.isTest`: нет подвкладки и пункта меню «Move to For Test / Move to Active», нет эндпоинтов `POST /telegram-channels/:id/for-test` и `/activate`, нет счётчика `counts.test`, бейджей «Test» (календарь постов, календарь публикаций, кампании бота), `channelIsTest` в ответах календарей, фильтров `isTest` в дашборде, напоминаниях, сверке публикаций, алерте просроченных постов и выборах каналов. Канал, у которого колонка всё ещё `true`, показывается в Active как обычный. Колонка `isTest` и индекс остаются в БД (удаление колонки отдельной задачей позже: старые инстансы API во время выката ещё читают колонку; сами каналы Test и Test 2 в Business удаляет задача 158). Параметры `test` и `includeTest` в запросах API принимаются и игнорируются для закэшированных клиентов.

Приёмка (локально, до мержа): на тестовой БД канал с `isTest=true` виден в Active, счётчиков For Test нет, `?lifecycle=test` ведёт в Active; регрессии в `telegram-channel-catalog-select.spec.ts`, `telegram-channels-route-state.test.ts`, `telegram-channel-cache.test.ts`, календарных тестах. После выката только смоук: `/api/health` содержит коммит PR, во вкладке Channels нет «For Test» (просмотр без изменения данных).

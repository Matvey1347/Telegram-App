---
id: 1
title: Перенос времени ВП
project: nexeloq
stage: 1
status: done
order: 10
depends: [0]
links: PR #27, #29, #30, #34, #47, #59, #60, #65, #74, #82; R1c фронт: пункт меню «Move publication time» (PR ниже); R1b3b: allowlist снят (PR ниже), ожидает приёмки на проде
estimate: 8
---
Подробности и приёмка: docs/ROADMAP.md, раздел 1.

проверено: 2026-12-17 UTC, версия ee4dd95e (содержит R1b3b/R1c), тестовая область «Test», приватный канал «Test 2»: ВП с двумя публикациями через UI (первая 05:38Z), «Move publication time» первой на +30 мин (06:08Z) — UI закрыл модалку без ошибки, у второй публикации время и Telegram-сообщение не изменились (08:50Z, scheduled id 40). В 05:39Z (после старого времени) пост не вышел (SCHEDULED, telegramMessageIds пуст); в 06:08:01Z вышел ровно один раз (telegramMessageIds [90], PUBLISHED), вторая публикация осталась SCHEDULED. Окно ±30 мин от слотов соблюдено. Пункт 5 (ошибка Telegram при переносе) на проде не воспроизводился, покрыт регрессией `cross-promotion-publication-time-move.service.spec.ts` (refused → 409). Очистка: ВП удалён через приложение, оба managed-поста 404, корзина пуста, клиентов `zz_r1_partner` нет; ID: plan cps3f2405e39e7241c8af3a48, posts cmxr48cum0o630cn8gtbwmqmp/cmxr48iw60o660cn854jdynu0. Первая попытка (plan cps85cfac8e208f38ac77dba7, posts cmxr41e120o4i0cn88tv6pmnw/cmxr41k870o4l0cn8qj703lgi) удалена до публикации из-за выхода переноса в окно слота 07:10.

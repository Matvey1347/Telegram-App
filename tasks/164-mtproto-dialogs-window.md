---
id: 164
title: MTProto sync-dialogs: искать админ-каналы глубже последних 200 диалогов
project: nexeloq
stage: 1
status: done
order: 0
depends: []
links: R158; apps/api/src/telegram/shared/mtproto/telegram-mtproto-account.ts
origin: agent
estimate: 1
---
Найдено при R158: у аккаунта @tgManage770 каналы старше последних 200 диалогов не попадали в sync-dialogs и импорт («No channels selected»). Окно поиска расширено до 1000 диалогов (страницами по 100 внутри GramJS), `complete` считается от нового лимита. Регресс-тест: админ-канал на позиции 300 находится.

Приёмка: в workspace Test после sync-dialogs для @tgManage770 видны «Test HiBot» и «Test 2».

проверено: 2026-12-15 UTC, версия 1fbead5541b8e619b0412991f603e423497b7d78, в workspace Test «Sync channels» для @tgManage770 показал 20 каналов, среди них «Test Hi Bot» и «Test 2» (без добавления, тестовых данных не создавалось).

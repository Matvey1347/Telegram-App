---
id: 9520
title: Бот без Finance-приложения не может публиковать («Telegram bot is not connected»)
project: nexeloq
stage: 1
status: accepting
order: 71
depends: []
links: https://github.com/Matvey1347/Telegram-App/issues/1791; задачи 7 и 9163
origin: agent
estimate: 1
---
Найдено на прод-приёмке задачи 7 (2026-12-22). Два обычных бота подключены в workspace
Test, оба админы «Test 2» с правом публикации, первый назначен основным. Планирование поста
с кнопкой падает: 400 «Telegram bot is not connected», пост становится `FAILED`.

Причина: `botTokenForSource` ищет запись бота с `runtimeStatus: 'ACTIVE'`. Это состояние
вебхука приложения: `ACTIVE` получает только бот с приложением Finance, остальные после
подключения остаются `DISABLED`, включить их нельзя («Select a bot application before
enabling the runtime»). Поэтому обычный бот виден в источниках и в порядке публикации, но
отправить ничего не может, и переключение основной → резервный не работает.

Исправление: для отправки нужен сохранённый токен и активное подключение
(`botIntegration.isActive`), состояние вебхука не проверяется.

Приёмка: в Test подключить двух обычных ботов, назначить порядок, пройти сценарии задач 7
и 9163.

Проверка 2026-12-23: исправление в main (#1791 через #1792, telegram-channel-access.service.ts: без фильтра runtimeStatus). Прод-приёмка в Test (два обычных бота, сценарии задач 7 и 9163) ещё не пройдена.
Деплой подтверждён 2026-12-23 02:57 UTC: api.nexeloq.com/api/health = 723adac9094475c81b529cd15c19d1bc558c98c1, #1792 (59d6d8ecd) входит. Прод-приёмка за проверяющим.

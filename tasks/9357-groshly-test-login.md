---
id: 9357
title: Вход агентов в Groshly под тестовым админом без владельца
project: nexeloq
stage: 1
origin: owner
status: done
order: 9357
depends: []
links: слова владельца 2026-12-19 и 2026-12-20 («кода для входа в Groshly у меня нет и не будет, сам получи вход»)
estimate: 3
---

# Вход агентов в Groshly под тестовым админом без владельца

## Решение

Штатный путь: CRM workspace Test под Test Agent отправляет `/start finlogin_<token>` боту Groshly от подключённого MTProto @tgManage770 (`POST /telegram-crm/conversations/:id/messages`); страница Groshly сама завершает вход. Скрипт `tools/agents/groshly-test-login.mjs`, документ `docs/agents/GROSHLY_TEST_LOGIN.md`. Секреты из БД не нужны.

## Регрессионный тест

`tools/agents/groshly-test-login.test.mjs`: разбор `.env.users`, ссылка challenge, отказ при сессии не тестового админа.

## Приёмка

Один реальный прогон на проде: скрипт печатает «OK, залогинен как тестовый админ», `storageState` 0600, открыта главная, в Groshly ничего не создано. Однократная настройка: `crmSendEnabled` для @tgManage770 в Test (включено 2026-12-21).

проверено: 2026-12-21 05:15 UTC, версия 78f2d515de33459bb3c1638cbce387340396059d, prod-прогон groshly-test-login.mjs: «OK, залогинен как тестовый админ Адмін», exit 0, storageState 0600, главная /app открыта (баланс 0.00, ничего не создано), сообщение с токеном удалено скриптом (CONFIRMED), тестовых данных не осталось.

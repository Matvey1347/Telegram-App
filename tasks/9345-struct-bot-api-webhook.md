---
id: 9345
title: Bot API client: webhook (STRUCT-08)
project: nexeloq
stage: 2
status: done
order: 12160
depends: [9344]
links: docs/audits/2026-12-20-structure.md STRUCT-08
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-08. Файлы: apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:141,246.

Шаг: `telegram-bot-webhook-api.ts` по тому же шаблону, отдельным PR после профиля.

Тесты до/после: То же.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Результат

`telegram-bot-webhook-api.ts`: setWebhook, deleteWebhook, getWebhookInfo, getUpdates; фасад
`TelegramBotApiClient` и экспорты прежние, `call` (guard, таймаут, ошибки) не менялся.
Commands и menu button не переносились: это настройка бота, не доставка обновлений.
Шов теста: публичные методы клиента + HTTP на `fetch` (`telegram-bot-webhook-api.spec.ts`),
зелёный до и после переноса. Приёмка: проверяющий после деплоя смотрит, что webhook ботов
в Test зарегистрирован и бот отвечает.

проверено: 2026-12-22 20:43 UTC, версия b8966faf27f6075e03e8f33a3260579d74423247 (содержит 104d5db3d); getWebhookInfo прод-ботов nexeloq_bot и nexeloq_support_bot: webhook на api.nexeloq.com, pending 0, ошибок доставки нет. `/help` из CRM workspace Test (маркер ZZ-9345-20261222) дошёл до webhook: POST /telegram/system-bot/webhook 201 за 434 мс, ошибок в логах нет. Текст ответа бота не видели (CRM sync аккаунта Test выключен); своих ботов в Test нет. Сообщение `/help` удалено с revoke, ответ бота остался в чате @tgManage770 с @nexeloq_bot.

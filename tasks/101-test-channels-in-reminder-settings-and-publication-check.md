---
id: 101
title: Тестовые каналы в списке напоминаний и в сверке публикаций (isTest)
project: nexeloq
stage: 1
status: in_progress
order: 40
depends: [88]
links: найдено R88 (PR #93), реализация PR #128
estimate: 2
---
После задачи 88 ежедневный отчёт «нет постов» не включает тестовые каналы, но список каналов в настройках/превью (`telegram-channel-reminders.service.ts`, метод `read()`) и проход `publication-check-due` по-прежнему не фильтруют `TelegramChannel.isTest`. Исключить тестовые каналы там же по тому же признаку, без новых запросов и таймеров. Регрессии: тестовый канал не появляется в превью и не попадает в сверку; обычный канал по-прежнему попадает. Публикационную линию не трогать.

Приёмка: в тестовой базе есть обычный канал и тестовый (`isTest: true`). В настройках напоминаний и в превью виден только обычный канал; превью по id тестового канала возвращает «Channel is unavailable». Ежедневная сверка публикаций (`publication-check-due`) считает и сообщает только обычный канал. Регрессионные тесты: `apps/api/src/domains/telegram/telegram-channels/telegram-channel-reminders.service.spec.ts` и `telegram-channel-publication-check-due.service.spec.ts`.

Реализация: признак `isTest: false` добавлен в общую константу `activePublicationChannels`, которой пользуются `read()`, превью, сверка и ежедневный отчёт. Отдельный дублирующий фильтр в отчёте удалён.

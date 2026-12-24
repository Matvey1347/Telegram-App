---
id: 1397
title: Use a single Rich Message for long one-photo AI Posting Bot schedules
project: nexeloq
stage: 1
status: done
order: 1397
depends: [1382]
links: https://github.com/Matvey1347/Telegram-App/issues/1397
origin: owner
estimate: 2
---

Schedule a ready organic draft with a single photo and a formatted caption over the Bot API caption limit through the ordinary Bot-only Autopilot flow. Preserve the selected slot and verify the deadline worker sends the complete formatted post once with one message ID. Use a localhost PostgreSQL fixture and a stub Telegram transport for acceptance.

проверено: 2026-12-22 (UTC), версия 5b15bd007519aa885e76784de6c219f06b249017 (API; web 216dea314), оба SHA содержат 5cb4ad606; `production:acceptance-preflight` ok (2 тестовых канала Test), www.nexeloq.com отвечает 200. На SHA API по сценарию: новая локальная PostgreSQL-база и заглушка Telegram, 2 набора, 62/62 теста; `Rich Message restart (ready draft)`: готовый черновик с одним фото и форматированной подписью 4097 знаков сохранил выбранный слот, worker в дедлайн один раз вызвал `sendRichMessage` с полным HTML, один message ID, повторный проход ничего не отправил. Фикстура входит через `publisher.publishManagedPost` (его вызывает Autopilot Bot). Временная база удалена. Реальная отправка в Telegram на проде не делалась: сценарий задаёт заглушку.

---
id: 9573
title: Статистика ВП-папок — воронка считает только ожидающие заявки
project: nexeloq
stage: 1
status: queued
order: 86
depends: [9543]
links:
origin: agent
estimate: 1
---
Найдено в задаче 9543. `mutual-promotion-statistics.service.ts` передаёт в `buildCampaignFunnel`
`requests = requestedCount` (только прирост ожидающих), поэтому «% of requests» и `requestPrice`
участника расходятся с определением кампаний (ожидающие + одобренные) и могут превысить 100%.
Нужно решить, считать ли прямые вступления заявками (для не-request ссылок сейчас `requestPrice = null`).

Приёмка: у участника с одобренными и ожидающими заявками доля не выше 100% и совпадает с определением
кампаний; есть регрессионный тест.

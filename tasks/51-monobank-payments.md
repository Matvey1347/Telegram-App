---
id: 51
title: Monobank: автоматическое обнаружение оплаты
project: nexeloq
stage: 3
status: in_progress
order: 136
depends: [9]
links: 
estimate: 6
---
Интеграция с Monobank: система сама видит пришедший платёж и привязывает к сделке, агент может закрыть сделку. Крипта и BLIK не нужны: в таких случаях агент зовёт владельца.

## План срезов

1. (PR 1, сделан) Чистый матчер: разбор webhook Monobank `StatementItem` и сопоставление платежа со сделкой (по референсу в комментарии, затем по уникальной сумме остатка; неоднозначно — не гадать; крипта и BLIK — позвать владельца). `telegram-ad-sales/domain/monobank-payment-matcher.ts`.
2. Приём webhook (подпись/секрет, идемпотентность по `externalId`, таблица необработанных платежей) — нужен доступ провайдера Monobank, см. `docs/external-integrations/finance-bank-import.md`.
3. Инструмент агента `confirmPayment` через `AgentToolRunner`: создаёт платёж сделки через `createPayment`, закрывает сделку; при CALL_OWNER/AMBIGUOUS уведомляет владельца.

---
id: 51
title: Monobank: автоматическое обнаружение оплаты
project: nexeloq
stage: 3
status: blocked
order: 136
depends: [9]
links: 
estimate: 6
---
Интеграция с Monobank: система сама видит пришедший платёж и привязывает к сделке, агент может закрыть сделку. Крипта и BLIK не нужны: в таких случаях агент зовёт владельца.

## План срезов

1. (PR 1, сделан, #888 влит) Чистый матчер: разбор webhook Monobank `StatementItem` и сопоставление платежа со сделкой (по референсу в комментарии, затем по уникальной сумме остатка; неоднозначно — не гадать; крипта и BLIK — позвать владельца). `telegram-ad-sales/domain/monobank-payment-matcher.ts`.
2. Приём webhook (подпись/секрет, идемпотентность по `externalId`, таблица необработанных платежей) — нужен доступ провайдера Monobank, см. `docs/external-integrations/finance-bank-import.md`.
3. Инструмент агента `confirmPayment` через `AgentToolRunner`: создаёт платёж сделки через `createPayment`, закрывает сделку; при CALL_OWNER/AMBIGUOUS уведомляет владельца.

## Блокер

Срез 1 влит (#888). Срезы 2 и 3 не начать без решений владельца: (а) доступ провайдера Monobank и `keyId` — личный `X-Token` клиента для SaaS удалён, см. `docs/external-integrations/finance-bank-import.md`; (б) у сделки нет поля референса для комментария платежа и нет привязки «счёт Monobank → счёт workspace», без них `confirmPayment` не может вызвать `createPayment`. Вопрос владельцу: есть ли у Nexeloq доступ к Monobank provider API (или идти через личный токен только для собственного workspace), и какой счёт принимает оплаты?

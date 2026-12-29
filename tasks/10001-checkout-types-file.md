---
id: 10001
title: "Продажа рекламы: типы оформления в отдельный файл, чтобы не выйти за предел 800 строк"
project: nexeloq
stage: 1
status: in_progress
order: 10001
depends: []
links: "issue #2480"
origin: agent
estimate: 1
---
После #2142 в `telegram-ad-sales-checkout.service.ts` почти 800 строк, это жёсткий предел
`architecture:check`. С #2254 файл его превышает, на сведённом дереве с #2288 вышло 802.

Сделано: три типа (`CreatedPlacement`, `TelegramAdSalesPaymentlessReservationInput`,
`TelegramAdSalesReservationInput`) перенесены в `telegram-ad-sales-checkout.types.ts`.
Поведение и предел не меняются.

## Приёмка

tsc API и тесты checkout проходят. `architecture:check` проходит на main вместе с #2254 и #2288.

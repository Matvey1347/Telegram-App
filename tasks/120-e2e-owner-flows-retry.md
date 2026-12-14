---
id: 120
title: Сквозные тесты: ссылка кампании, правка рекламы, долг Groshly (повтор задачи 59)
project: nexeloq
stage: 1
status: queued
order: 78
depends: []
links: повтор задачи 59
estimate: 4
---
Повтор задачи 59. Проверка 2026-12-14, main bdd7540b: в `scripts/qa/e2e/scenarios` есть vp-create-edit, ad-multi-channel, deal-transaction, groshly-partial-refund, groshly-recurring-payment. Покрыты: правка ВП, продажа рекламы на два канала с переносом, транзакция сделки, возврат и регулярный платёж Groshly.
Не хватает (раздел Backlog в docs/qa/E2E_OWNER_FLOWS.md): правка существующей рекламы, регистрация ссылки кампании, активация ВП с промо и ссылкой отслеживания, долг Groshly (добавление и погашение).
Сценарий приёмки: `pnpm test:e2e` в CI на PR содержит перечисленные сценарии на `e2e_*` базе, все зелёные; Backlog в документе пуст.

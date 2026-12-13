---
id: 119
title: Сквозные тесты: недостающие сценарии владельца (повтор задачи 59)
project: nexeloq
stage: 1
status: queued
order: 77
depends: []
links: повтор задачи 59, PR #69
estimate: 3
---
Повтор задачи 59. Проверка 2026-12-13 на main 5b599e9d: в `scripts/qa/e2e/scenarios` есть vp-create-edit, ad-multi-channel, deal-transaction, groshly-partial-refund, groshly-recurring-payment. Не хватает сценариев: редактирование рекламы (ad-multi-channel только создаёт), регистрация ссылки кампании, перепланирование ВП/рекламы, долг Groshly как отдельный сценарий (проверить, покрыт ли в partial-refund).

Приёмка: `pnpm test:e2e` на тестовой базе проходит с новыми сценариями; в CI job `e2e-owner-flows` они зелёные; каждый новый сценарий падает на заведомо сломанном поведении.

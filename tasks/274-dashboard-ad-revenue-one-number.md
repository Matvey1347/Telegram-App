---
id: 274
title: Дашборд: карточка «Выручка от продажи рекламы» — одна цифра
project: nexeloq
stage: 1
status: in_progress
order: 274
depends: []
links: apps/web dashboard-page.tsx; packages/shared dashboard-insights.ts
origin: owner
estimate: 1
---

# Карточка «Выручка от продажи рекламы» — одна цифра

Владелец: хватит одной цифры «сколько заработано с рекламы». Из карточки убраны подтверждённые/запланированные размещения, «Не включено в выручку», нераспределённые оплаты и оплаты на проверке; поле `advertisingRevenueRecognitionForPeriod` и `advertisingRecognition` удалены из API и контракта (других потребителей нет).

## Сценарий приёмки

1. Дашборд, выбранный период: в карточке только заголовок и одна большая цифра.
2. Регрессия: `dashboard-page.test.tsx`, тест «shows ad revenue as one number…».

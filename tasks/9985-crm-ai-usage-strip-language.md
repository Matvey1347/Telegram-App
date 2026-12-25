---
id: 9985
title: "Клиенты: полоса «Расходы AI» на языке интерфейса (повтор задачи 9823)"
project: nexeloq
stage: 2
status: accepting
order: 9
depends: []
links:
origin: agent
estimate: 1
---
Повтор задачи 9823. Тексты `crmClients.*` на проде верные, но на том же экране `/new/ad-sales` полоса расходов AI смешивает языки (390 и 1440 px).

- Русский интерфейс: видно «$10.21 + unknown», подпись для чтения с экрана — «AI Usage».
- Английский интерфейс: видно «токенов», «запросов», «Статистика →», подсказка «Расходы за текущий месяц». В коде по-русски также загрузка, ошибка с кнопкой «Повторить», «в обработке» и «Нет данных о расходах».

Где: `apps/web/src/components/features/operations/ai/crm-ai-usage.tsx` и « + unknown» в `aiCost` (`ai-format.ts`). Полоса общая: её показывает `crm-navigation.tsx`, так что поправятся и другие экраны с ней.

Приёмка: `/new/ad-sales` на 390 и 1440 px. На русском в полосе нет английских слов, на английском нет русских, включая `aria-label` и `title`; суммы и числа прежние. Тест на оба языка, в том числе для загрузки, ошибки и пустого ответа.

PR #2389 merged; review and all 7 CI checks passed. Component tests cover both locales and all requested states. Local browser sign-in did not complete, so viewport acceptance remains pending on the Test workspace.

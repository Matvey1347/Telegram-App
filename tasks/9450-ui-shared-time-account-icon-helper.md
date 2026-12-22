---
id: 9450
title: Импорт лидов и транзакции финансов: общее время и общий хелпер иконок опций счёта
project: nexeloq
stage: 1
origin: owner
status: accepting
order: 9450
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 2
---

# Импорт лидов и транзакции финансов: общее время и общий хелпер иконок опций счёта

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила native-date-input (time), select-without-icons. Дата и Select счёта в `pay-leads-modal.tsx` уже сделаны в #1260; сумма оттуда переехала в 9453.

## Что сделать

Файлы (3–5, до 300 строк):

- `apps/web/src/components/features/growth/ad-sales/crm/leads/lead-material-import.tsx`
- `apps/web/src/components/features/finance/internal/transaction-modal.tsx (вынести локальный хелпер иконок счёта в общий)`

Заменить на общие компоненты: TimeInput, общий хелпер иконок опций счёта, CurrencyAmountInput. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

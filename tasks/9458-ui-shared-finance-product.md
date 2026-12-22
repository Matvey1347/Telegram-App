---
id: 9458
title: Finance (Groshly): Select счёта с иконками и поля type=number в продуктовых компонентах
project: nexeloq
stage: 1
origin: owner
status: accepting
order: 9458
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 3
---

# Finance (Groshly): Select счёта с иконками и поля type=number в продуктовых компонентах

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила select-without-icons, native-number-input.

## Что сделать

Файлы (3–5, до 300 строк):

- `products/finance/web/components/investments/finance-investment-action-modal.tsx`
- `products/finance/web/components/ledger/finance-quick-investment.tsx`
- `products/finance/web/components/ledger/finance-quick-regular-payment.tsx`
- `products/finance/web/components/obligations/finance-debt-create-modal.tsx`
- `products/finance/web/components/obligations/finance-regular-payment-editor.tsx`

Заменить на общие компоненты: продуктовые обёртки Finance (finance-controls) с financeAccountSelectEmoji; не импортировать продукт из платформы. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

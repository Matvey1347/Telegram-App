---
id: 9453
title: Продажи рекламы: суммы с видимой валютой (ad-sale, цены, детали сделки)
project: nexeloq
stage: 1
origin: owner
status: accepting
order: 9453
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 3
---

# Продажи рекламы: суммы с видимой валютой (ad-sale, цены, детали сделки)

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила money-input-without-currency.

## Что сделать

Файлы (3–6, до 300 строк):

- `apps/web/src/components/features/growth/ad-sales/ad-sale-modal.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sale-network-pricing.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sale-placement-card.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-detail-editors.tsx`
- `apps/web/src/components/features/growth/ad-sales/deal-pricing.tsx`
- `apps/web/src/components/features/growth/ad-sales/pay-leads-modal.tsx` (цена за лид; дата и счёт уже в #1260)

Заменить на общие компоненты: CurrencyAmountInput. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

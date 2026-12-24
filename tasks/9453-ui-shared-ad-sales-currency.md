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

проверено: 2026-12-24 (UTC), прод `ef81f494a` (код #1503). Workspace Test, Test Agent, Chrome 390 px, маркер ZZ-9453-20261224.
- Валюта видна в поле: сумма продажи, цена в строке размещения новой продажи (777.5 попало в сумму), цена размещения в карточке сделки, сумма оплаты, «Amount received» (чужие каналы), цена за заявку в новой продаже и в карточке сделки, цена в «Оплатили заявки» (появляется после выбора счёта). После выбора счёта в гривне поле показывает UAH.
- Сохранение: продажа создана на 1250.5 UAH, цена размещения и оплата изменены на 1300.75, API вернул 1300.75 в обоих местах.
- Снимков «до» нет.
- Уборка: продажа cmy1lvc8x01uj0cqrw4tlwwkf удалена (404) вместе с операцией; счёт cmy1lt7d501ra0cqrdatimhys удалён через приложение (в базе остаётся неактивным).
- Статус остаётся accepting: по приёмке нужны локальные снимки до/после на 390 px, снимков «до» нет.

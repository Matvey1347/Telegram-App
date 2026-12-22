---
id: 9451
title: Финансовые суммы с type=number: общее поле суммы (перевод, участники, расходы взаимопиара)
project: nexeloq
stage: 1
origin: owner
status: accepting
order: 9451
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 3
---

# Финансовые суммы с type=number: общее поле суммы (перевод, участники, расходы взаимопиара)

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила native-number-input (деньги).

## Что сделать

Файлы (3–5, до 300 строк):

- `apps/web/src/components/features/finance/internal/finance-overview-modals.tsx`
- `apps/web/src/components/features/workspace/workspace-member-finance.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-bulk-expense-controls.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-folder-detail-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-participants-editor.tsx`

Заменить на общие компоненты: CurrencyAmountInput. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

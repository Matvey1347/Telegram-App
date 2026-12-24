---
id: 9458
title: Finance (Groshly): Select счёта с иконками и поля type=number в продуктовых компонентах
project: nexeloq
stage: 1
origin: owner
status: done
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

проверено: 2026-12-22 UTC, версия a1c881c458a03a7d7b4f47119128fc5208cc2d6d (nexeloq-web; содержит dcce89fbe), прод `www.nexeloq.com/finance/<botId>`, 390 px, ru. API Finance подменён в браузере тестовыми данными ZZ-9458, записи перехвачены: на сервере ничего не создано, чистить нечего. Увидено: исправляемая оценка (📅, дата, сумма; в запросе `correctsValuationId`), быстрые взнос (🏠, USD) и регулярный платёж (🏡, 42 USD) с прежним телом запроса, «Повторять каждые» без type=number (abc/0x1 не принимаются, пусто/0/3651 блокируют, 2 уходит как `intervalCount: 2`), горизонтальной прокрутки нет. `finance-debt-create-modal` из интерфейса не открывается (нет кнопки действия «долг»): проверен только тестом компонента; 3 файла / 24 теста зелёные, `audit:ui-shared-controls` зелёный, в allowlist этих файлов нет. Снимки «до» не делались. groshly.nexeloq.com эти компоненты не использует (там свои формы в `groshly/main.jsx`).

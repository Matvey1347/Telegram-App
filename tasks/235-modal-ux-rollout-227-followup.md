---
id: 235
title: Единый UX сохранения в модалках: Groshly: остаток 227 (долги: создание/погашение; регулярные платежи)
project: groshly
stage: 2
status: in_progress
order: 235
depends: [227]
links: задача 227, задача 210, docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Остаток серии 227 (срез 1 урезан до ~300 строк): `obligations/finance-debt-create-modal.tsx`, `finance-debt-settlement-modal.tsx` (убрать inline `ErrorState` ошибки погашения, кнопку в `footer`, `loading={pending}`, тосты через родителя `finance-debts.tsx`), `finance-regular-payment-confirm.tsx`, `finance-regular-payment-editor.tsx`, `finance-regular-payment-future-amount.tsx`. Образец уже сделанного: `finance-debt-editor.tsx`, `investments/*`. Тесты оборачивать в `FinanceFeedbackProvider`, строки `saved` в `i18n/regular-payments.ts` на en/uk/ru. `finance-regular-payment-history.tsx` и `savings/finance-savings-history.tsx` read-only: правки не нужны.

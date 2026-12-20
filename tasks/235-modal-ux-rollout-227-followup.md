---
id: 235
title: Единый UX сохранения в модалках: Groshly: остаток 227 (долги: создание/погашение; регулярные платежи)
project: groshly
stage: 2
status: done
order: 235
depends: [227]
links: задача 227, задача 210, docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Остаток серии 227 (срез 1 урезан до ~300 строк): `obligations/finance-debt-create-modal.tsx`, `finance-debt-settlement-modal.tsx` (убрать inline `ErrorState` ошибки погашения, кнопку в `footer`, `loading={pending}`, тосты через родителя `finance-debts.tsx`), `finance-regular-payment-confirm.tsx`, `finance-regular-payment-editor.tsx`, `finance-regular-payment-future-amount.tsx`. Образец уже сделанного: `finance-debt-editor.tsx`, `investments/*`. Тесты оборачивать в `FinanceFeedbackProvider`, строки `saved` в `i18n/regular-payments.ts` на en/uk/ru. `finance-regular-payment-history.tsx` и `savings/finance-savings-history.tsx` read-only: правки не нужны.

## Приёмка — 2026-12-20

Проверено: 2026-12-20 UTC, версия 9cddd5fc16885cb88495f2ecc705901e21231f0c; health API, Nexeloq web и Groshly: ok, коммит PR входит в версию деплоя. Локально finance-web: 107 файлов, 687 тестов прошли; три e2e на одноразовой PostgreSQL 17 прошли, база удалена. Компонентные тесты долгов и регулярных платежей прошли; e2e долга и регулярного платежа прошли. Ручная проверка всех состояний окон не выполнялась. Данные на проде не создавались. Принято по совокупности проверок решением координатора.

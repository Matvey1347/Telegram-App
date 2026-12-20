---
id: 232
title: Единый UX сохранения в модалках: Groshly: окно импорта (остаток задачи 226: операция, перевод, импорт)
project: groshly
stage: 2
status: done
order: 232
depends: [226]
links: задача 226, задача 210, docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 2
---
Остаток серии 226 (срез 1 урезан до ~300 строк по ревью): `ledger/finance-transaction-editor.tsx`, `ledger/finance-transfer-editor.tsx` (кнопку в `footer`, `form={formId}` у перевода; ошибки возврата/регулярного платежа через `pushToast`, `archivedPaymentAccount` оставить inline как валидацию) и `shared/finance-import-modal.tsx` (запуск импорта). Тесты окон оборачивать в `FinanceFeedbackProvider`; ключ `savedToast` уже в core i18n. `loading` у `Modal`, действия в `footer`, успех: окно закрывается и один alert, ошибка: окно и введённые данные остаются, один alert через `useFinanceFeedback().pushToast`, inline-ошибку убрать, строки в `i18n/*` на en/uk/ru. Регрессионные тесты как в 226. Read-only окна `finance-transaction-detail-modal.tsx` и `finance-transaction-filters.tsx` проверены в 226: правки не нужны (нет сохранения/действия).

## Приёмка — 2026-12-20

Проверено: 2026-12-20 UTC, версия 9cddd5fc16885cb88495f2ecc705901e21231f0c; health API, Nexeloq web и Groshly: ok, коммит PR входит в версию деплоя. Локально finance-web: 107 файлов, 687 тестов прошли; три e2e на одноразовой PostgreSQL 17 прошли, база удалена. Компонентные finance-import-modal (16 тестов), finance-transfer-editor (12 тестов) и finance-transactions (11 тестов) прошли. Ручная проверка всех состояний окон не выполнялась. Данные на проде не создавались. Принято по совокупности проверок решением координатора.

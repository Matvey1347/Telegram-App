---
id: 227
title: Единый UX сохранения в модалках: Groshly: долги, регулярные платежи, инвестиции, история накоплений
project: groshly
stage: 2
status: accepting
order: 227
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading={mutation.isPending}` у Groshly `Modal` (`finance-modal`), в `onSuccess` модалка закрывается и `useFinanceFeedback().pushToast(copy.saved, "success")`, в `onError` `pushToast(<текст ошибки>, "error")`; inline-блок ошибки убрать (дублирует алерт); добавить недостающие строки в `i18n/*` на en/uk/ru (есть parity-тест). Образец: `savings/finance-savings*.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `products/finance/web/components/investments/finance-investment-action-modal.tsx`
- `products/finance/web/components/investments/finance-investment-editor.tsx`
- `products/finance/web/components/obligations/finance-debt-create-modal.tsx`
- `products/finance/web/components/obligations/finance-debt-editor.tsx`
- `products/finance/web/components/obligations/finance-debt-settlement-modal.tsx`
- `products/finance/web/components/obligations/finance-regular-payment-confirm.tsx`
- `products/finance/web/components/obligations/finance-regular-payment-editor.tsx`
- `products/finance/web/components/obligations/finance-regular-payment-future-amount.tsx`
- `products/finance/web/components/obligations/finance-regular-payment-history.tsx`
- `products/finance/web/components/savings/finance-savings-history.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.


Срез 1 (PR этой ветки): investment-action-modal, investment-editor (+родители), debt-editor. Остаток вынесен в задачу 234. Read-only окна истории (`finance-regular-payment-history`, `finance-savings-history`) правок не требуют.

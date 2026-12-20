---
id: 211
title: Единый UX сохранения в модалках: Nexeloq: общий ConfirmDeleteModal, продажи рекламы (кроме CRM), внутренние финансы, импорт из System Bot (часть 1)
project: nexeloq
stage: 2
status: done
order: 211
depends: [210]
links: PR #647 (e70aa8aa3), задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/ui/confirm-delete-modal.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sale-modal.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sales-clients-table.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sales-inventory-modal.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sales-post-link-dialogs.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-details-modal.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sales-sales-tab.tsx`
- `apps/web/src/components/features/growth/ad-sales/client-orders-modal.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

## Приёмка — 2026-12-20

На проде API и web: 9cddd5fc16885cb88495f2ecc705901e21231f0c содержит PR #647; Test Agent вошёл в Test. Повторно прошли компонентные тесты окна продажи и окна инвентаря. PR #647 также указывает компонентные проверки редактирования клиента, привязки и создания поста, сохранения и удаления сделки; ConfirmDeleteModal выполнена в #646. В описании PR #647 зафиксирован локальный сценарий редактирования клиента при 390×844 и 1366×850: ожидание, ошибка с сохранением данных и успешное закрытие; остальные сценарии проверялись компонентными тестами. Новых тестовых записей на проде не создавалось.

---
id: 213
title: Единый UX сохранения в модалках: Nexeloq CRM: клиенты, сообщения, задачи, теги, copilot (часть 1)
project: nexeloq
stage: 2
status: blocked
order: 213
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/growth/ad-sales/crm/copilot/crm-copilot.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-chat-media-controls.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-contact-action-modal.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-contact-tasks.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-create-client-dialog.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-delete-conversation-dialog.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-inbox-preview.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

частичная проверка: 2026-12-16 UTC, версия d86c4cbf3e8690c8d39a2211e96e735ceb1720b1, workspace Test: «Add client» — на ошибку сервера (имя >160 симв.) окно осталось открытым с данными, лоадер в теле и футер disabled во время запроса, один алерт с ошибкой, без loading-тоста; успех закрыл окно; «Contact info» Save changes — лоадер, затем закрытие. Не проверено на проде (нет приватного тестового канала, preflight scope=0): copilot, медиа-контролы, удаление переписки, задачи — покрыты юнит-тестами PR. Тестовый клиент ZZ-213-20261216 (cmxqiwxqp017a0coavfmb0d3e) архивирован через API приложения (UI удаления клиента нет), в активном списке отсутствует.

Блокеры приёмки: не подтверждены удаление архивированного тестового клиента и отсутствие связанных тестовых записей; нет записи о проверке мобильного и десктопного превью; crm-chat-media-controls исключён из PR #633 без оформленного продолжения.

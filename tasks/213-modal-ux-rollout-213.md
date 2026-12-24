---
id: 213
title: Единый UX сохранения в модалках: Nexeloq CRM: клиенты, сообщения, задачи, теги, copilot (часть 1)
project: nexeloq
stage: 2
status: done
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

## Приёмка — 2026-12-20

Локально: профильные тесты (web vitest 114/114, API jest 130/130 на ветке от main). Прод: версия деплоя содержит коммиты, дымовая проверка api/www/groshly health = 200, тестовых данных на проде не создавалось.

проверено: 2026-12-20 UTC, версия 9cddd5fc16885cb88495f2ecc705901e21231f0c, PR #633 входит в деплой; веб-тесты CRM-модалок зелёные в профильном прогоне; health 200.

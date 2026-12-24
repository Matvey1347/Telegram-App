---
id: 214
title: Единый UX сохранения в модалках: Nexeloq CRM: клиенты, сообщения, задачи, теги, copilot (часть 2)
project: nexeloq
stage: 2
status: done
order: 214
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/growth/ad-sales/crm/crm-message-action-dialog.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-message-composer.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-message-editor.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-sales-controls.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-tag-creation.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-unanswered-follow-up.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

## Итог (2026-12-16)

Часть 1 влита в #650: теги, рассылка, действия с сообщениями, follow-up, sales-controls (`loading`, футер disabled, закрытие по успеху, окно остаётся при ошибке, тесты). Остальные окна из списка без правок: `crm-message-composer.tsx` (подтверждение вставки AI-текста — только локальное состояние) и `crm-message-editor.tsx` (`CrmExpandedMessageEditor` — редактор текста «Готово», сохранение inline вне Modal) не создают, не сохраняют и не удаляют на сервере. Локальная приёмка: vitest по 5 crm-тестам зелёный; loading-тостов в этих файлах нет.

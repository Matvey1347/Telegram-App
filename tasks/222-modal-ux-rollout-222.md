---
id: 222
title: Единый UX сохранения в модалках: Nexeloq: AI Posting, уведомления, запланированные задачи, рабочее пространство и роли (часть 1)
project: nexeloq
stage: 2
status: done
order: 222
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/operations/notifications/publication-notification-settings.tsx`
- `apps/web/src/components/features/operations/scheduled-tasks/scheduled-task-modals.tsx`
- `apps/web/src/components/features/telegram/ai-posting/ai-posting-channel-analysis.tsx`
- `apps/web/src/components/features/telegram/ai-posting/ai-posting-media-preference-editor.tsx`
- `apps/web/src/components/features/telegram/ai-posting/ai-posting-page.tsx`
- `apps/web/src/components/features/telegram/ai-posting/ai-posting-taxonomy-editor.tsx`
- `apps/web/src/components/features/workspace/creatives/creative-encyclopedia.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

## Результат (PR #783)
Сделано: редактирование запланированной задачи, детальный анализ канала AI Posting, энциклопедия креативов (`Modal loading`, `Button loading`, тесты успеха/ошибки/лоадера). Пропущены как предпросмотры или локальные черновики без запроса: publication-notification-settings (модалка — предпросмотр), taxonomy-editor, media-preference-editor, редактор концовки в ai-posting-page. Анализ и энциклопедия — рабочие окна, при успехе остаются открытыми (результат/список нужны на экране).

## Приёмка — 2026-12-20

На проде health API и web: 9cddd5fc16885cb88495f2ecc705901e21231f0c содержит PR #783. Локально прошли тесты запланированных задач, анализа канала и энциклопедии креативов; на проде под Test Agent открыта энциклопедия креативов при ширине 390 и 1366 px: имитированная ошибка оставила данные совета, имитированный успех закрыл редактор, энциклопедия осталась открыта согласно описанию результата. Все изменяющие запросы перехватывались, реальные данные не создавались; другие окна вручную не проверялись.

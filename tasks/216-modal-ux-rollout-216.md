---
id: 216
title: Единый UX сохранения в модалках: Nexeloq Telegram: посты, группы постов, публикации, расписания, календарь (часть 1)
project: nexeloq
stage: 2
status: done
order: 216
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/telegram/publication-plan-calendar/publication-calendar-slot-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/add-posts-to-group-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/channel-analytics/channel-analytics-posts-table.tsx`
- `apps/web/src/components/features/telegram/telegram/managed-post-group-form-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/managed-post-group-publication-modals.tsx`
- `apps/web/src/components/features/telegram/telegram/managed-post-groups-workspace.tsx`
- `apps/web/src/components/features/telegram/telegram/managed-post-history-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/managed-post-move-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/managed-post-telegram-link.tsx`
- `apps/web/src/components/features/telegram/telegram/managed-post-usage-modal.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

## Итог

Срез 1 влит в main (PR #654): перенос, группы, добавление постов, публикация, расписание, сброс в черновики. Read-only окна `publication-calendar-slot-modal.tsx` и `managed-post-usage-modal.tsx` проверены, правки не нужны. Остаток (ссылка на пост, ручная коррекция аналитики, восстановление из истории) оформлен задачей 240.

проверено: 2026-12-18 UTC, версия dc59427cc1138b9ff28e0c6d000300ea851be939 (api+web health), prod, workspace Test / каналы Test 2 → Test Hi Bot: окно переноса публикации (managed-post-move-modal): во время действия лоадер в теле окна и основная кнопка disabled, один итоговый алерт, нет loading-тоста, окно закрылось после успеха, черновик оказался в целевом канале. Окна групп (форма группы, добавление постов, публикация/расписание группы) на проде недоступны: компоненты групп не подключены ни к одному маршруту, покрыты тестами PR #654 (managed-post-group-modals-feedback.test.tsx), на проде не воспроизводились. Тестовый черновик V216-VERIFY-1218-A (cmxs5yra6003w0co3b6qc40gz) удалён, в списках Test 2 и Test Hi Bot и в Корзине его нет.

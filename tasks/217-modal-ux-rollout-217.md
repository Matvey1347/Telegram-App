---
id: 217
title: Единый UX сохранения в модалках: Nexeloq Telegram: посты, группы постов, публикации, расписания, календарь (часть 2)
project: nexeloq
stage: 2
status: done
order: 217
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/telegram/telegram/managed-posts-import-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/managed-posts-import-source.tsx`
- `apps/web/src/components/features/telegram/telegram/post-groups-import-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/post-preview-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/posts-workspace/telegram-calendar-import-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/posts-workspace/telegram-post-workspace.tsx`
- `apps/web/src/components/features/telegram/telegram/publication-schedules-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/reschedule-channel-posts-button.tsx`
- `apps/web/src/components/features/telegram/telegram/reset-channel-scheduled-posts-button.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-time-posts-control.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

проверено: 2026-12-18 UTC, версия dc59427cc1138b9ff28e0c6d000300ea851be939 (содержит PR #655), прод workspace Test (канал Test 2): окно «Publication schedules» — Save schedule с маркером ZZTEST-V217-VERIFY-1218 показал лоадер в теле окна, один тост «Schedule created» без Processing-тоста, окно вернулось к списку; удаление — один тост «Schedule deleted», список снова пуст (созданных данных не осталось). Окно «Время публикаций» и сброс в черновики на проде не прогонялись (покрыты регрессионными тестами PR #655); остальные окна ушли в 2171–2175.

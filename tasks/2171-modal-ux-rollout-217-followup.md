---
id: 2171
title: Единый UX сохранения в модалках: остаток задачи 217 (импорт постов и групп, перенос расписания, календарь, удаление постов)
project: nexeloq
stage: 2
status: done
order: 2171
depends: [217]
links: задача 217 (PR этой серии), задача 210
origin: owner
estimate: 3
---
Объём этого PR: импорт групп (`post-groups-import-modal.tsx`). Остальные окна перенесены в задачу 2172.

Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`. Убрать `startOperation`/`setProgress` для сохранений в модалке (фоновые задачи остаются). Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`, задача 217 (`telegram-time-posts-control.tsx`, `publication-schedules-modal.tsx`).

Остаток задачи 217 (время постов, расписания публикаций, сброс в черновики, восстановление версии и удаление формата/слота планировщика сделаны в 217):
- `apps/web/src/components/features/telegram/telegram/managed-posts-import-modal.tsx` и `managed-posts-import-source.tsx` (убрать `startOperation` для запуска импорта из окна)
- `apps/web/src/components/features/telegram/telegram/post-groups-import-modal.tsx` (`startOperation` в запуске импорта)
- `apps/web/src/components/features/telegram/telegram/reschedule-channel-posts-button.tsx` (окно переноса расписания с `setProgress`)
- `apps/web/src/components/features/telegram/telegram/posts-workspace/telegram-calendar-import-modal.tsx` (мастер импорта календаря, `autoPlannerBusy`)
- `apps/web/src/components/features/telegram/telegram/posts-workspace/create-telegram-post-deletion.ts` + окна удаления поста и выбранных постов в `telegram-post-workspace.tsx` (сейчас окно закрывается сразу, прогресс в `setProgress`)
- пропущены как read-only: `post-preview-modal.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

проверено: 2026-12-18 UTC, версия web c9dbf591fb6d (api dc4a356f0452), оба содержат коммит a4256f84c (PR #760); в коде окна нет startOperation/setProgress, есть Modal loading + Button loading + useModalAction.run rethrow, тесты PR покрывают ошибку с сохранением данных, лоадер без тоста, успех, частичный импорт; на проде в workspace Test (Test Hi Bot, Test 2) окно импорта открывается без ошибок, режим groups из UI прода недостижим (открывается только unified), данных не создавалось, чистить нечего; jest локально не гонял (нет node_modules в worktree), CI PR был зелёным.

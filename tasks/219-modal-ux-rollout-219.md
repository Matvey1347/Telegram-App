---
id: 219
title: Единый UX сохранения в модалках: Nexeloq Telegram: каналы (настройки, синхронизация, аналитика, сети, экспорт, инвайт-ссылки) (часть 2)
project: nexeloq
stage: 2
status: done
order: 219
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/telegram/telegram/telegram-channel-message-templates-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-channels-analysis-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-channels-import-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-channels-networks-panel.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-channels-workspace.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-dynamics-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-invite-link-maintenance-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-network-form-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-source-channel-access-list.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-sync-channels-review-modal.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

проверено: 2026-12-19 23:20 UTC, версия 4a51179d9f3f4e89154dea4a96d5afe03dc74fb4 (содержит PR #782), прод Nexeloq, workspace Test под Test Agent: окно «Create network» — пустое имя и меньше 2 каналов показывают ошибку валидации, окно остаётся открытым с введёнными данными и без лоадера; сохранение с маркером ZZ-219-20261220 — лоадер в теле окна, футер disabled, нет Processing/loading-тоста, один алерт «Network created.», окно закрылось. Тестовая сеть cmxv1aq5k007b0co1enrlfmqz удалена через приложение, в списке и в корзине её нет; в Business ничего не создавалось. Остальные окна серии (импорт, анализ, инвайт-ссылки) покрыты тестами PR #782.

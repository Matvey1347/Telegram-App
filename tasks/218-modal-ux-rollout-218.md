---
id: 218
title: Единый UX сохранения в модалках: Nexeloq Telegram: каналы (настройки, синхронизация, аналитика, сети, экспорт, инвайт-ссылки) (часть 1)
project: nexeloq
stage: 2
status: done
order: 218
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/telegram/telegram/channel-analytics/channel-analytics-sync-status.tsx`
- `apps/web/src/components/features/telegram/telegram/channel-economics-editor.tsx`
- `apps/web/src/components/features/telegram/telegram/channel-presentation-settings-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/channel-reimport-delete-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/channel-settings-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/channel-sync-scope-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/channel-system-bot-access-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/channel-traffic-attribution-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/content-hypotheses-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/invite-link-preview-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-channel-export-modal.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

проверено: 2026-12-17 UTC, версия a4256f84c1e6d4d4501c42d531ec7d2e89526c7f, на проде в workspace Test (канал Test 2) открыто «Channel settings»: ввод в Short description и Save показал лоадер по центру тела окна при видимых хедере и футере (Cancel/Save disabled, Save с лоадером), без Processing/loading-тоста; после успеха окно закрылось, единственный алерт «Channel settings saved», значение сохранилось. Тестовое значение удалено через то же окно и проверено (поле пустое). Ветка ошибки на проде не воспроизводилась (покрыта регрессионными тестами PR #651); вложенное окно presentation-settings проверено только тестами.

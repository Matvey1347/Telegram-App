---
id: 229
title: Единый UX сохранения в модалках: Nexeloq Telegram: аккаунты, боты, эмодзи, шаблоны, редакторы, импорт (часть 3)
project: nexeloq
stage: 2
status: in_progress
order: 229
depends: [210, 221]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (остаток задачи 221; пароль, шорткаты, возможности аккаунта, подключение аккаунта/бота и удаление сделаны в 221):
- `apps/web/src/components/features/telegram/telegram/telegram-account-qr-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-custom-emoji-packs-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-custom-emoji-picker-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-inline-keyboard-editor.tsx`
- `apps/web/src/components/features/telegram/telegram/unified-import-modal.tsx` (убрать `startOperation` для сохранения в окне)
- окна кода и синхронизации каналов в `telegram-account-panels.tsx` (sync review, startLogin) — по необходимости

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

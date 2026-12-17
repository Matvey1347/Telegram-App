---
id: 221
title: Единый UX сохранения в модалках: Nexeloq Telegram: аккаунты, боты, эмодзи, шаблоны, редакторы, импорт (часть 2)
project: nexeloq
stage: 2
status: done
order: 221
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/telegram/telegram/telegram-account-panels.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-account-password-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-account-qr-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-crm-account-capabilities.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-custom-emoji-packs-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-custom-emoji-picker-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-inline-keyboard-editor.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-text-editor-shortcuts-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/unified-import-modal.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

проверено: 2026-12-17 UTC, версия 119fe8cd66cd806220a365e87d4bf05ddacc2cc8 (содержит e440dfae), прод workspace Test: окно сочетаний клавиш редактора и окно настроек MTProto-аккаунта открываются без ошибок; ConfirmDeleteModal на тестовом черновике QA-221-verify-20261217 закрылся сразу, удаление ушло фоновой задачей без loading-алерта в окне; черновик удалён, в списке и корзине его нет. Не проверено на проде (нужен реальный вход в Telegram/опасные изменения аккаунта): пароль 2FA, CRM-возможности, ошибка-ветка; их покрывают регрессионные тесты PR #637.

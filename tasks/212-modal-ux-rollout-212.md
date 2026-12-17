---
id: 212
title: Единый UX сохранения в модалках: Nexeloq: общий ConfirmDeleteModal, продажи рекламы (кроме CRM), внутренние финансы, импорт из System Bot (часть 2)
project: nexeloq
stage: 2
status: done
order: 212
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/growth/ad-sales/deal-finance-transaction-delete-modal.tsx`
- `apps/web/src/components/features/finance/internal/finance-overview-modals.tsx`
- `apps/web/src/components/features/finance/internal/internal-finance-overview.tsx`
- `apps/web/src/components/features/finance/internal/linked-ad-sale-transaction.tsx`
- `apps/web/src/components/features/finance/internal/transaction-modal.tsx`
- `apps/web/src/providers/telegram-system-bot-import-conflict-provider.tsx`
- `apps/web/src/components/chat/attachment-preview.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

PR #646 влит: ConfirmDeleteModal (loader/закрытие при успехе), Finance-окна, удаление платежа ВП. Не требовали правки: attachment-preview (просмотр), telegram-system-bot-import-conflict-provider (подтверждение без действия в окне). Приёмка: превью телефон/десктоп.

проверено: 2026-12-17 UTC, версия e92fb03406b61b3394700c7383293ebfbf7b9e18 (содержит ea9d5ed4d, PR #646), прод workspace Test: создание счёта, создание транзакции (лоадер в теле окна, футер disabled, без loading-тоста, один алерт «Transaction saved», окно закрылось), удаление транзакции через ConfirmDeleteModal (лоадер, обе кнопки disabled, окно закрылось, транзакции нет). Ветку ошибки на проде не воспроизвести, покрыта тестами PR. Остаток: тестовый счёт ZZ-V212-0617 в Test заархивирован (удаления счетов в приложении нет).

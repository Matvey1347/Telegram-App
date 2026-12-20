---
id: 220
title: Единый UX сохранения в модалках: Nexeloq Telegram: аккаунты, боты, эмодзи, шаблоны, редакторы, импорт (часть 1)
project: nexeloq
stage: 2
status: done
order: 220
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/telegram/telegram-bots/ads/bot-ad-campaign-dialog.tsx`
- `apps/web/src/components/features/telegram/telegram-bots/ads/bot-ad-placement-dialogs.tsx`
- `apps/web/src/components/features/telegram/telegram-bots/configured-system-bot-profile-modal.tsx`
- `apps/web/src/components/features/telegram/telegram-bots/finance/finance-subscribers-section.tsx`
- `apps/web/src/components/features/telegram/telegram-bots/runtime-profile-modal.tsx`
- `apps/web/src/components/features/telegram/telegram-bots/telegram-bot-action-modals.tsx`
- `apps/web/src/components/features/telegram/telegram-bots/telegram-bot-runtime-deletion-modal.tsx`
- `apps/web/src/components/features/telegram/telegram-bots/telegram-support-thread.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-account-code-modal.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

## Приёмка — 2026-12-20

На проде health API и web: 9cddd5fc16885cb88495f2ecc705901e21231f0c содержит PR #652. В Test под Test Agent открыто окно Connect bot при ширине 390 и 1366 px, оно помещается в экран; отправка не выполнялась. Локально прошли тесты modal-save-ux, runtime и Finance support. Остальные окна покрыты компонентными тестами; вручную их сохранение и ошибки на двух размерах не проверялись.

Дополнительно: Playwright с перехватом всех изменяющих запросов в окне Connect bot при ширине 390 px показал сохранение введённого значения после имитированной ошибки и закрытие после имитированного успеха. Повтор после полной загрузки страницы при ширине 1366 px подтвердил тот же результат. Все изменяющие запросы перехватывались, реальные данные не создавались.

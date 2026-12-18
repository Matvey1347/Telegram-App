---
id: 225
title: Единый UX сохранения в модалках: Nexeloq: рекламные кампании, гипотезы, перекрёстное и взаимное продвижение, промо (часть 2)
project: nexeloq
stage: 2
status: done
order: 225
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/growth/ad-campaigns/hypothesis-form-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-folder-detail-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-folder-detail-skeleton-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-folder-form-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-folder-modals.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-invite-links-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/own-promotion-invite-links.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/promo-form-view.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/promo-preview-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/promo-quick-send-modal.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

проверено: 2026-12-18 UTC, версия dc4a356f0452960629bd78466711046ecbea2a94 (содержит b28177f56), дымовая проверка на проде в workspace Test: создание промо (PromoFormModal) показало лоадер в теле окна, кнопки disabled, без loading-тоста, при успехе окно закрылось; гипотеза с пустыми кампаниями — валидация оставила окно открытым с данными; тестовое промо ZZ-V225-VERIFY-1218 удалено через приложение, в списке и корзине его нет. Не проверялись вручную: ошибка API, окна взаимопиара и быстрой отправки промо (нужны публикации/боты), покрыты регрессионными тестами PR #638.

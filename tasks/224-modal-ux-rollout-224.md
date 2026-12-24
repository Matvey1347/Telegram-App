---
id: 224
title: Единый UX сохранения в модалках: Nexeloq: рекламные кампании, гипотезы, перекрёстное и взаимное продвижение, промо (часть 1)
project: nexeloq
stage: 2
status: done
order: 224
depends: [210]
links: задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Владелец требует по всему проекту: без loading-алерта при создании/сохранении/удалении, лоадер в теле модалки по центру видимой области (не закрывает хедер и футер, футер disabled), результат одним компактным алертом, при успехе модалка закрывается, при ошибке остаётся открытой с данными формы. Примитивы и правила готовы в задаче 210.

Для каждой модалки: `loading` у `Modal` (`mutation.isPending` либо `useModalAction().pending`), `Button loading` на основной кнопке, при успехе закрытие модалки, при ошибке модалка остаётся открытой с данными. Многозапросные сценарии (мастера, импорт, массовые действия) — `useModalAction().run(..., { rethrow })`; `useMutation` с авто-алертами — достаточно `loading={isPending}`. Убрать `startOperation`/`setProgress`/`useAppMutation` с loading-тостом для сохранений в модалке (фоновые задачи остаются). Если API-вызов оборачивается вручную — `withQuietApiFeedback` через хук. Образец: `ad-sales/ad-sale-modal.tsx`, `crm/crm-ad-sale-launcher.tsx`.

Окна для проверки (в списке есть read-only окна и предпросмотры: их пропустить, правка нужна только там, где есть создание, сохранение, удаление или запуск действия; найди список через `graphify query` и `rg "<Modal|ConfirmDeleteModal"` по этим файлам):
- `apps/web/src/components/features/growth/ad-campaigns/ads-filter-presentation.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/ads-workspace-hypotheses.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/ads-workspace.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/campaign-admission-view-analytics-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/campaign-form-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/campaign-invite-link-history-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/cross-promotion-plan-view.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/cross-promotion-plans-page.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/cross-promotion-publication-time-move-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/cross-promotion-publish-confirmation.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/cross-promotion-target-editor.tsx`

Регрессионные тесты для каждой правки: ошибка оставляет окно открытым с введёнными данными и без лоадера, успех закрывает окно, во время действия виден лоадер и футер disabled, нет `Processing`/loading-тоста. PR не более ~300 строк: если окон слишком много, остальные оформить следующей задачей из этой серии, не вторым PR на ту же. Приёмка локально в превью (телефон и десктоп); на проде только workspace Test, созданное удалить.

проверено: 2026-12-17 UTC, версия a4256f84c1e6d4d4501c42d531ec7d2e89526c7f (содержит #656), прод workspace Test: создание кампании (Test Hi Bot, маркер T224-verify-1217) — без loading-тоста, один алерт «Campaign created.», модалка закрылась; удаление через окно подтверждения — один алерт «Campaign deleted.», модалка закрылась; кампании нет ни в списке, ни в корзине. Ветка ошибки, телефон и остальные окна на проде не прогонялись (покрыты тестами PR).

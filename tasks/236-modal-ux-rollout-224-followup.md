---
id: 236
title: Единый UX сохранения в модалках: Nexeloq перекрёстное продвижение (часть 1б, остаток задачи 224)
project: nexeloq
stage: 2
status: in_progress
order: 236
depends: [224]
links: задача 224, задача 210 (примитивы), docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: owner
estimate: 3
---
Остаток задачи 224, не вошедший в первый PR (лимит ~300 строк). Тот же шаблон: `useModalAction().run(..., { rethrow })`, `loading` у `Modal`, `Button loading`, убрать `startOperation` с loading-тостом, закрытие при успехе, при ошибке окно остаётся с данными.

Окна:
- `cross-promotion-plans-page.tsx`: `startOperation` в saveMutation, replaceAndPublishNow, updatePublication; ConfirmDeleteModal (deleteMutation).
- `cross-promotion-publication-time-move-modal.tsx`: `Modal loading={move.isPending}`, `Button loading`.
- `cross-promotion-publish-confirmation.tsx`: `Modal loading={saving}`, `Button loading`, футер disabled.
- `cross-promotion-plan-view.tsx`: `Modal loading` при `saving || savingDraft`.

Регрессионные тесты: ошибка оставляет окно открытым с данными и без лоадера, успех закрывает окно, во время действия лоадер и футер disabled, нет `Processing`.
- `cross-promotion-target-editor.tsx`: окно «Create tracking invite link» (действие создания) — тот же шаблон.

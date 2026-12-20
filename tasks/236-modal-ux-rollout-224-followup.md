---
id: 236
title: Единый UX сохранения в модалках: Nexeloq перекрёстное продвижение (часть 1б, остаток задачи 224)
project: nexeloq
stage: 2
status: done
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

## Приёмка — 2026-12-20

Локально: профильные тесты (web vitest 114/114, API jest 130/130 на ветке от main). Прод: версия деплоя содержит коммиты, дымовая проверка api/www/groshly health = 200, тестовых данных на проде не создавалось.

проверено: 2026-12-20 UTC, версия 9cddd5fc16885cb88495f2ecc705901e21231f0c, PR #739 входит в деплой; cross-promotion-plans-page (15), publish-confirmation, target-editor тесты зелёные (ошибка оставляет окно, успех закрывает, лоадер/футер disabled); health 200.

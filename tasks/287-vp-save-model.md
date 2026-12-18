---
id: 287
title: ВП: единая модель сохранения, срез 1 — аудит, классификатор изменений, каталог отказов
project: nexeloq
stage: 1
status: in_progress
order: 287
depends: [286]
links: cross-promotion-plans; docs/telegram/CROSS_PROMOTION_SAVE_MODEL.md
origin: owner
estimate: 3
---

# ВП: стабилизация сохранения (срез 1)

Владелец 2026-12-18: сохранение ВП нестабильно, разные ветки дают разные ошибки на одно и то же действие.

## Срез 1

- Аудит: `docs/telegram/CROSS_PROMOTION_SAVE_MODEL.md` (матрица «действие × состояние», точки отказа, расхождения).
- `classifyPlanSave` (`packages/shared`): старый план + новая форма → операции add/remove/move/edit-content/edit-meta по слотам → один маршрут (`SCHEDULE_NEW`, `RESCHEDULE_ALL`, `ADD_PLACEMENTS`, `SAVE_HISTORY`, `REFUSE`). Веб выбирает путь только через него.
- Каталог отказов `CROSS_PROMOTION_SAVE_REFUSALS` (ru/uk/en, без кодов в тексте): гард, claim, time-move, completed-save бросают только его коды (`PLAN_BUSY`, `PLAN_CANCELLED`, `PLAN_CHANGED`, `UNSENT_SLOT_CHANGE`).
- Добавление будущего партнёр-поста в завершённый (COMPLETED) ВП больше не отказывает.

## Следующие срезы (предложение координатору)

- 288: ВП: перенос/удаление/правка не отправленных слотов через форму идут существующими операциями Telegram (строки 8, 10, 11, 14 матрицы); тихая потеря правки текста (строка 11).
- 289: ВП: API принимает одну операцию «сохранить форму», классифицирует на сервере; отчёт о частичном сохранении.
- 290: ВП: единые тексты `plan-lock`/`hold` и остальных EN-отказов через каталог, подсказки в форме.

## Сценарий приёмки

1. ВП со стартовавшим первым размещением и будущим вторым: добавить партнёр-пост на будущее время → сохраняется, запланирован в Telegram.
2. Перенос не отправленного слота этим сохранением → понятный текст на языке интерфейса, без кода и Correlation ID.
3. Двойной клик «Сохранить» → второй запрос отказывает с текстом «ВП сейчас изменяется».

Регрессии: `cross-promotion-plan-save-mode.test.ts` (строки матрицы), `cross-promotion-save-refusal.spec.ts`, `cross-promotion-unsent-slot-guard.spec.ts`, `toast-provider.test.tsx`.

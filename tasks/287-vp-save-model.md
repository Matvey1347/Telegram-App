---
id: 287
title: ВП: единая модель сохранения, срез 1 — аудит, классификатор изменений, каталог отказов
project: nexeloq
stage: 1
status: done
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
- Каталог отказов `CROSS_PROMOTION_SAVE_REFUSALS` (ru/uk/en, без кодов в тексте): гард, claim, time-move, completed-save бросают только его коды (`PLAN_HELD`, `PLAN_CANCELLED`, `PLAN_CHANGED`, `UNSENT_SLOT_CHANGE`).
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

проверено: 2026-12-19 UTC, версия API a77b832567267a09b0aae0f18179d498f1ee3a3e (содержит bf860eb5b, R287), область «Test», каналы «Test 2» (публикатор) и «Test Hi Bot» (вход Test Agent, вызовы API, не окно UI). ВП `ZZ-287-20261219` (plan cpsc102cc5708963fcf81f086): первая публикация 21:59Z отправлена, вторая в Telegram. (1) PATCH плана с новым будущим постом: 200, пост запланирован (managed post SCHEDULED), статус ВП ACTIVE; единственный 409 `CROSS_PROMOTION_PLAN_CHANGED` один раз сразу после отправки первого поста (гонка с обновлением ревизии), повтор прошёл. (2) перенос и правка текста не отправленного слота вместе с добавлением теперь сохраняются (200, `saveReport.moved`): текст отказа из сценария заменён срезами 298–301, отказ `UNSENT_SLOT_CHANGE` в этом пути не воспроизводится. (3) двойной одновременный PATCH: второй запрос 409 `CROSS_PROMOTION_PLAN_HELD` («Этот ВП сейчас изменяется» в ru-каталоге веба), первый 200, сохранён один слот (дважды). Один раз победивший запрос получил 400 `TELEGRAM_POST_PUBLISH_FAILED` с сырым текстом Prisma («Transaction not found»), слот не сохранён, остался осиротевший managed post FAILED: вынесено в задачу 303. Очистка: ВП удалён DELETE плана, ZZ-287 в списке планов 0, managed-посты плана 404 (ID: cmxuyhd1l00150con71a8o0ii, cmxuyhirw00180coniskqgx5p, cmxuyog0l002p0con427tgy6k, cmxuypbh6002y0conek06a5xz, cmxuyq08i00390con87welett, cmxuyqwu900070cmobr4ud6or, cmxuyr6fw000c0cmocbfhilxx). НЕ удалён: осиротевший FAILED-пост cmxuyqgsy003h0coni82203y4 в «Test 2» (DELETE даёт 500, в Telegram не отправлялся). Окно ±30 минут от публикаций соблюдено (21:55–22:15Z). Не проверено через UI.

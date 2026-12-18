---
id: 288
title: ВП: добавление партнёр-поста — честные коды отказа, русская ошибка в модалке, залипший claim
project: nexeloq
stage: 1
status: in_progress
order: 288
depends: [286]
links: cross-promotion-plans; замечания ревью #981; не блокеры, но владельцу нужна надёжность
origin: owner
estimate: 2
---

# ВП: добавление партнёр-поста — хвосты ревью #981

Замечания ревью другого провайдера к задаче 286 (после приёмки кликами на проде).

## Что делаем

1. **Свой код на каждый отказ планирования поста** (`telegram-managed-post-schedule-admission.ts`). Раньше все три отказа шли под общим `TELEGRAM_POST_PUBLISH_FAILED`: «такой же пост в тот же канал в ту же секунду» (на проде это и был ответ владельцу про «занято»), «такой же запрос уже идёт», «пост изменился во время планирования». Теперь `TELEGRAM_POST_SCHEDULE_DUPLICATE`, `TELEGRAM_POST_SCHEDULE_IN_PROGRESS`, `TELEGRAM_POST_CHANGED_DURING_SCHEDULING` с текстами ru/en.
2. **Ошибка внутри модалки ВП на языке интерфейса.** Модалка показывала английский текст сервера (или «Request failed…»); теперь код ошибки переводится, неизвестный код в ru даёт русский общий текст. Ключ `telegram.posts.error.generic` перенесён в `common`, чтобы он был на `/ad-campaigns`.
3. **Залипший claim добавления.** Если процесс упал между `claimAddition` и `releaseAddition`, план оставался в `RESCHEDULING`, и каждое следующее добавление получало «ВП сейчас изменяется». Теперь claim, не менявшийся дольше общего таймаута `RESCHEDULING_TIMEOUT_MS` (5 минут), забирается следующим запросом.
4. **Успешное добавление** покрыто интеграционным тестом сервиса (`cross-promotion-plan-scheduling.service.spec.ts`, ветка `addPlacements`); офлайн e2e (`vp-add`) не может запланировать пост без Telegram.

## Приёмка

- Unit: `telegram-managed-post-schedule-admission.spec.ts`, `cross-promotion-plan-addition-claim.spec.ts`, `error-codes-catalog.test.ts`.
- Прод (Test, Test Agent, клик): дубликат поста в тот же канал и время даёт отказ с кодом `TELEGRAM_POST_SCHEDULE_DUPLICATE` и русским текстом в ru-интерфейсе.

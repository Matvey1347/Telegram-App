---
id: 1520
title: Освободить будущий слот подтверждённо отсутствующего нативного дубля
project: nexeloq
stage: 1
status: done
order: 1520
depends: [1418]
links: https://github.com/Matvey1347/Telegram-App/issues/1520
origin: owner
estimate: 1
---

# 1520 — Release the slot of a confirmed missing native duplicate

An owner previews and applies the retirement of one exact future `MISSING`
native row whose identical content is already published. The operation never
sends to or deletes from Telegram.

Acceptance: the exact occurrence becomes AVAILABLE, the published copy and all
other schedules are unchanged, a replay changes nothing and a later import does
not revive the row. Stale approvals, incomplete reads, ambiguous copies, claims,
uncertain sends, ads and VP are refused.

The live copy must be proven identical in photo and link targets, no other
published copy of any age may exist, and an import already in progress cannot
recreate the row after retirement.

## Проверка на проде

2026-12-22, версия `3dc81fcc5bb5be6314a3a26d17cf925741a6c67a` (содержит #1526 и #1656).
Под Test Agent в workspace Test, в обоих тестовых каналах: preview несуществующей пары
и пары из одного ID отклонён (409), apply без одобренного digest отклонён (403).
Записей не создавалось. PostgreSQL-регрессия задачи прошла в CI этой версии.

Не проверено на проде: preview реальной пары, освобождение слота, повтор и повторный импорт.
Для этого нужны будущая нативная строка `MISSING` с опубликованной копией (в Test таких нет;
запланированное сообщение нужно удалить в Telegram вне приложения) и одобренный владельцем
digest в `TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS`. Дефект не найден, статус остаётся `accepting`.

### Прод-приёмка — 2026-12-22: принято

Workspace Test, «Test 2», два прогона. Версии API 04af7082 и c6b593d3. Каждый раз: пост опубликован, одинаковый пост запланирован нативно, его отложенное сообщение удалено в Telegram, после синхронизации строка стала `MISSING`.

- Прогон без слота (`cmxz8kggm000q0cqgaqdn1bs4` / `cmxz8mivb001u0cqgy2v28r59`): preview 200; чужой отпечаток 403; первое снятие 409 «Complete Telegram evidence could not be read.» (безопасный отказ), следующее 201; дубль `FAILED` без времени.
- Прогон со слотом (`cmxz8xn8900110coab6wgktcm` / `cmxz8xswm00160coaf3skdwak`, 2027-01-20 19:30 UTC): слот `OCCUPIED` → снятие 201 → `AVAILABLE`.
- В обоих прогонах повтор вернул 201 `retired`, повторный импорт ничего не создал и дубль не вернул. Опубликованная копия осталась `PUBLISHED`.
- `TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS` до проверки не было. В ней были только отпечатки этих двух пар; значение очищено без перезапуска и применится со следующим деплоем. Посты и сообщения удалены.

## Дожим приёмки 2026-12-22

Версия прода 0f97a7b44bc6d6a4fe7dc15e352a30bcb6337c78; отклоняющие ответы маршрута проверены раньше, освобождение слота не проверено. Дефект не найден.

Нужно от владельца: удалить прямо в Telegram одно отложенное сообщение тестового канала, которое подготовит агент, и разрешить добавить digest из preview в `TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS` на Railway.

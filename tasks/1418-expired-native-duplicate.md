---
id: 1418
title: Восстановить просроченный дубликат расписания Telegram
project: nexeloq
stage: 1
status: done
order: 1418
depends: [1414]
links: https://github.com/Matvey1347/Telegram-App/issues/1418
origin: owner
estimate: 1
---

# 1418 — Recover an expired native scheduled duplicate

An owner-approved expired imported native schedule can be withdrawn after
verifying a distinct published copy. Keep the published copy and prevent stale
queue observations from reviving the imported row.

Acceptance: withdraw the exact expired scheduled ID, verify the published ID
still resolves, and reconcile the imported row. A lost acknowledgement must
retain the claim and forbid a repeat dispatch. Deployment depends on #1415.

## Статус

Код влит в main (#1419): точный ID просроченного расписания отзывается после проверки отдельной опубликованной копии (точное совпадение текста и идентичности, дата не раньше слота), опубликованный ID сохраняется, строка импорта сверяется; потерянный ACK сохраняет claim и журнал и запрещает повторную отправку. Тесты: `telegram-expired-native-duplicate.spec.ts`, `.postgres.integration.spec.ts`, `telegram-scheduled-import-withdrawals.spec.ts`. Остаётся прод-приёмка проверяющим после деплоя (зависит от #1415); класс «Telegram-интеграции».

## Прод-проверка 2026-12-22 (не закрывает задачу)

Версия API `83de6a364adb634f1741fa91ae8ec87f53ece09d` (содержит #1419), preflight пройден. Test Agent, workspace Test, несуществующий postId, только отклоняемые запросы: preview — 409 `No eligible expired native duplicate`, неодобренный POST — 403, пустое тело — 400, неверный токен — 401. Данные не создавались, в Telegram ничего не отправлялось и не удалялось.

Не проверено на проде: отзыв точного просроченного ID, сохранность опубликованной копии, сверка строки, потерянный ACK. Для этого нужен импортированный нативный пост с прошедшим сроком, всё ещё стоящий в очереди Telegram (намеренно такое не создать), и одобренный владельцем digest в `TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS`. Дефект не найден. Статус остаётся `accepting`: координатору решить, достаточно ли тестов #1419 и этой проверки, или ждать реального случая.

## Дожим приёмки 2026-12-22

Версия прода 0f97a7b44bc6d6a4fe7dc15e352a30bcb6337c78 содержит #1419; нужен импортированный просроченный пост, всё ещё стоящий в очереди Telegram. Дефект не найден.

Нужно от владельца: разрешить закрыть задачу по локальным тестам — сбой, который она чинит, на проде намеренно не создать (плюс нужен одобренный digest).

## Решение владельца (2026-12-22)

«закрываем по локальным тестам»: нужный сбой на проде намеренно не воспроизвести, задача принята по локальным тестам. Прод-проверки самого сбоя не было.

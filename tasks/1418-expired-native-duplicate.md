---
id: 1418
title: Восстановить просроченный дубликат расписания Telegram
project: nexeloq
stage: 1
status: accepting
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

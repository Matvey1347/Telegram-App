---
id: 9816
title: "Суммы вложений участников видны только с правом на финансы"
project: nexeloq
stage: 1
status: in_progress
order: 10
origin: agent
estimate: 1
---
Суммы вложений в разделе участников должны подчиняться тому же праву `finance.view`, что и остальные финансовые методы.

- `GET /workspace-members/investments/summary` требует `finance.view`.
- `GET /workspace-members` работает для всех, но без права не содержит `investmentSummary` и не читает вложения.
- `GET /workspace-members/:memberId/investments` остаётся как был: владелец видит всех, участник только себя, так же как в `member-finance`. Тесты закрепляют это.

Приёмка: у роли без `finance.view` сводка отвечает 403, страница «Участники» открывается без ошибок и чужих сумм; у владельца и у роли с `finance.view` суммы прежние.

---
id: 68
title: Дашборд: убрать мёртвое поле categoryBreakdown из API
project: nexeloq
stage: 1
origin: agent
status: in_progress
order: 98
depends: [34]
links: issue #196; PR #204; остаток ревью PR #57 (R34)
estimate: 1
---
После удаления диаграммы «Категории расходов на каналы» с дашборда поле categoryBreakdown не используется вебом, но API строит и отдаёт его: dashboard.service.ts (~544), dashboard-surface.ts (~95), api-types/operations/dashboard.ts (~80), shared-контракт при наличии. Убрать из API, контракта и фикстур, тест на форму ответа. Запускать после мержа #57.

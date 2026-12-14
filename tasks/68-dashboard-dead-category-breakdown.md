---
id: 68
title: Дашборд: убрать мёртвое поле categoryBreakdown из API
project: nexeloq
stage: 1
origin: agent
status: done
order: 98
depends: [34]
links: issue #196; PR #204; остаток ревью PR #57 (R34)
estimate: 1
---
После удаления диаграммы «Категории расходов на каналы» с дашборда поле categoryBreakdown не используется вебом, но API строит и отдаёт его: dashboard.service.ts (~544), dashboard-surface.ts (~95), api-types/operations/dashboard.ts (~80), shared-контракт при наличии. Убрать из API, контракта и фикстур, тест на форму ответа. Запускать после мержа #57.

Развёрнуто: 2026-12-14 UTC, API deployment 72ebab79bd0ff72eb1e19986551818721cbb962d (SUCCESS); проверка ответа в основном workspace ожидается.
Проверено 2026-12-14: GET /dashboard/summary на проде без categoryBreakdown.

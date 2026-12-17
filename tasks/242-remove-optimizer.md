---
id: 242
title: Убрать оптимизатор (LaunchAgent, тред, код, доки)
project: nexeloq
stage: 1
status: in_progress
order: 242
depends: []
links: tools/agents/optimizer.mjs, tools/agents/optimizer-service.mjs, tools/agents/launchd/com.nexeloq.optimizer.plist, docs/agents/OPTIMIZER.md
origin: owner
estimate: 2
---
Владелец (2026-12-16): оптимизатор не нужен («если он не нужен, то убрать его»). Он раз в час будил отдельный тред и сам тратил токены. LaunchAgent `com.nexeloq.optimizer` уже выгружен вручную, plist перенесён в `~/.config/nexeloq-agents/disabled/`, тред оптимизатора заархивирован.

Сделать:
- Удалить `tools/agents/optimizer.mjs`, `optimizer-service.mjs`, их тесты, `tools/agents/launchd/com.nexeloq.optimizer.plist`, `docs/agents/OPTIMIZER.md`, `docs/agents/COST_OPTIMIZER_PLAN.md` (если они только про него).
- В `dispatch.mjs` убрать `ensureOptimizerService` и поле `optimizer` из строки лога (и из теста). Убрать упоминания оптимизатора из `progress.mjs`, `snapshot.mjs`, `usage-collect.mjs`, `digest-html.mjs`, `cost-ratio.mjs`, `progress-site/index.html`, `docs/agents/PROGRESS_AND_USAGE.md` и AGENTS/MULTI_AGENT, если они ссылаются на него; не ломать расчёт стоимости и ограничения бюджета задач (`over budget`), если они живут отдельно.
- Задачи 103 и 138 (постоянные треды оптимизатора) перевести в `status: done` с пометкой «оптимизатор убран задачей 242», убрать их из очереди диспетчера.

Приёмка локально: `pnpm test` для `tools/agents` зелёный (`node --test tools/agents/*.test.mjs`), `node tools/agents/progress.mjs roadmap --check` без ошибок, в репозитории нет ссылок на `optimizer` кроме истории и ADR. Прод не затрагивается.

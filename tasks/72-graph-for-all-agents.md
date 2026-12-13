---
id: 72
title: Граф кода для всех агентов (раздача и свежесть)
project: nexeloq
stage: 1
origin: coordinator
status: done
order: 1
depends: []
links: PR #45
estimate: 1
---
Исполнители работают в чистых worktree от origin/main, где нет `graphify-out/` (он в .gitignore), поэтому искали по grep. Сделано: `tools/agents/graph.mjs` (refresh/seed/status: один канонический граф origin/main, клон в worktree за ~10 с, обновление только AST без LLM), `delegate.mjs` вставляет пункт 0 «граф сначала» в каждую задачу и ревью и обновляет граф перед запуском, правила в `docs/agents/MULTI_AGENT.md` (раздел «Граф и расход токенов»), `AGENTS.md`, `OWNER_WISHES.md`. Приёмка: новый исполнитель в первой команде делает `graph.mjs seed`, `graphify query` отвечает, в отчёте нет чтения файлов целиком.

Приёмка агентом, 2026-12-13. На свежей рабочей копии агент выполнил `node tools/agents/graph.mjs seed` и получил узлы задач через `graphify query`.

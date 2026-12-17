---
id: 77
title: Оценка и подключение инструментов, снижающих расход токенов
project: nexeloq
stage: 1
origin: coordinator
status: done
order: 5
depends: [72]
links: docs/agents/TOKEN_TOOLS.md, PR #509
estimate: 2
---
Кроме графа проверить на трёх закрытых задачах, что даёт измеримую экономию без потери качества: дешёвые модели (Haiku) для поиска и сводок; сжатие вывода команд; ограничение размера чтения файлов; кэш docs; subagent для поиска в одном домене; повторное использование `graphify save-result` (обратная связь графа: полезные и тупиковые запросы). Результат: таблица «инструмент, экономия токенов, риск», подключаем победителей (WORKFLOW, delegate.mjs, docs), остальное отклоняем с причиной. Ветка от `t3/backlog-launch-coordination`, PR против неё. Выполнять после 73 (нужны измерения).

проверено: 2026-12-16 UTC, версия f71f72b8c932cda5fdd46bdbcd20b5f15cbad700, docs-задача без UI: деплой api/web содержит коммит 787a7533 (merge-base --is-ancestor), docs/agents/TOKEN_TOOLS.md содержит таблицу «инструмент, экономия, риск, решение» по замерам на задачах 42, 22, 43 (подключены Haiku, quiet.mjs, окно чтения, save-result; кэш docs и subagent отклонены с причиной), правила подключены в tools/agents/delegate.mjs и docs/agents/MULTI_AGENT.md; тестовых данных на проде не создавалось.

---
id: 75
title: Запуск только затронутых тестов и короткий вывод команд
project: nexeloq
stage: 1
origin: coordinator
status: queued
order: 4
depends: [72]
links: 
estimate: 2
---
Логи полного lint/test/build съедают токены. Добавить `graph.mjs tests <файлы|git diff>`: по `graphify affected` находит затронутые тесты и печатает готовую команду pnpm; обёртка `tools/agents/quiet.mjs <команда>` показывает только итог и первые N строк ошибок (полный лог в файл, путь печатается). Правила в WORKFLOW: сначала затронутые тесты, полный прогон один раз перед PR. Приёмка: на трёх последних PR команда выбирает набор, содержащий добавленные в PR тесты; вывод успешного прогона до 20 строк. Ветка от `t3/backlog-launch-coordination`, PR против неё.

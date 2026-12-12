---
id: 99
title: Привести статусы задач в tasks/ к реальности (что уже смержено в main)
project: nexeloq
stage: 1
origin: coordinator
status: done
order: 1
depends: []
links: PR #100
estimate: 2
---
Статусы в `tasks/*.md` давно не обновлялись: многие задачи смержены в main, но числятся queued/in_progress, поэтому сайт прогресса показывает «готово 1 из 48». Для каждой задачи найди по `git log origin/main --merges` (заголовки «Merge pull request #N», имена веток rNN-…, названия) смерженные PR; если задача целиком смержена и задеплоена, поставь `accepting`, в `links` перечисли PR; если смержена часть, оставь `in_progress` с пояснением в `links`; ничего не ставь в `done` (это делает проверяющий агент по задаче 98). Чёрных ящиков нет: на сомнительных случаях оставь прежний статус и выпиши их в отчёт. Перегенерируй `node tools/agents/progress.mjs roadmap`. Делай от ветки `t3/backlog-launch-coordination` (там актуальные tasks/), PR в эту ветку, не в main, потому что файлы задач живут там до переноса в main.

Приёмка агентом, 2026-12-13. У PR #100 зелёный CI. При перепроверке на `97d1f977` команда `node tools/agents/progress.mjs roadmap --check` прошла.

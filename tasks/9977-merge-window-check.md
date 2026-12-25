---
id: 9977
title: Одна команда проверяет окно публикаций перед мержем в main
project: nexeloq
stage: 1
status: in_progress
order: 10
origin: coordinator
links: issue #2336; tools/agents/merge-window.mjs; docs/agents/ENGINEERING_RULES.md#development-workflow
estimate: 1
---

25.12.2026 четыре PR (#2274, #2296, #2304, #2298) влиты внутри запрещённых ±30 минут вокруг ВП, и каждый
перезапустил API. Правило держалось на внимательности агентов, а список слотов в вводной диспетчера был вписан
руками и этой публикации не содержал.

`node tools/agents/merge-window.mjs`: «можно» (0), «нельзя до HH:MM UTC, причина» (1), «не удалось проверить» (2).
Читает расписание рекламы и ВП из прод-базы (только чтение), добавляет 15 минут на деплой.

Приёмка: `node --test tools/agents/merge-window.test.mjs`; на Mac агентов команда отвечает и ничего секретного
не печатает.

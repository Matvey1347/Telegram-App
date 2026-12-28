---
id: 9951
title: "Диспетчер не запускает Sonnet и Fable"
project: nexeloq
stage: 1
status: done
order: 9951
depends: []
links: ""
origin: owner
estimate: 1
---
Владелец 25.12.2026: Fable и Sonnet не использовать, из Claude только другие модели.
`delegate.mjs`: вместо Sonnet — Opus, quick и `--plan` — Haiku, переключатель Fable убран.

Приёмка: `node --test tools/agents/delegate*.test.mjs` — ни один уровень не выбирает Sonnet или Fable.

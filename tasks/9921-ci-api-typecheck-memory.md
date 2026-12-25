---
id: 9921
title: "CI: проверка типов API падает по памяти"
project: nexeloq
stage: 1
status: in_progress
order: 9921
depends: []
links: ""
origin: agent
estimate: 1
---
`api-checks` дважды (#2178, #2183) упал: `tsc` не хватило кучи 6144 МБ.
Лимит шага typecheck поднят до 8192 МБ (раннер публичного репозитория — 16 ГБ).

Приёмка: `api-checks` зелёный на этом PR и на следующих PR без out of memory.

---
id: 9921
title: "CI: проверка типов API падает по памяти"
project: nexeloq
stage: 1
status: done
order: 9921
depends: []
links: ""
origin: agent
estimate: 1
---
`api-checks` дважды (#2178, #2183) упал: `tsc` не хватило кучи 6144 МБ.
Лимит шага typecheck поднят до 8192 МБ (раннер публичного репозитория — 16 ГБ).

Приёмка: `api-checks` зелёный на этом PR и на следующих PR без out of memory.

Сделано: PR #2234 (влит 25.12.2026, 05:46 UTC).

Проверка 25.12.2026 по всем 695 прогонам `ci.yml` с 04:57 до 17:49 UTC: шаг
`pnpm --filter api typecheck` упал 2 раза, оба по памяти и оба со старым лимитом
6144 МБ на ветках без этой правки (`t3/9876-today-full-width`,
`t3/9877-publication-summary-screen`). С лимитом 8192 МБ падений шага нет.

проверено: 2026-12-25 22:08 UTC, версия 2e2e7f542c0d848b214aa3e731150a78be26a26f (API и web), f9b32149ead01fa821ac15676463437a1d9c3646 (Groshly), обе содержат #2234 (5b25a597b). Дымовая проверка: health трёх хостов отвечает ok, главные страницы www.nexeloq.com и groshly.nexeloq.com отдают 200; в `ci.yml` на `main` лимит typecheck 8192 МБ. Данные не создавались.

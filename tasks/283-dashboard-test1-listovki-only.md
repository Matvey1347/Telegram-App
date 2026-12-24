---
id: 283
title: Дашборд, тест 1: только сетка «Листовки», с реальными заявками на ВП
project: nexeloq
stage: 1
status: done
order: 283
depends: []
links: dashboard; theories
origin: owner
estimate: 2
---

Показывать только сетку «Листовки» (по имени), скрыть All/VP. «Заявок на ВП»: если
по ссылкам нет наблюдений, берём счётчики участников плана ВП (inviteRequestedAtStart/End).

## Приёмка — 2026-12-20

Локально: профильные тесты (web vitest 114/114, API jest 130/130 на ветке от main). Прод: версия деплоя содержит коммиты, дымовая проверка api/www/groshly health = 200, тестовых данных на проде не создавалось.

проверено: 2026-12-20 UTC, версия 9cddd5fc16885cb88495f2ecc705901e21231f0c, PR #966 входит в деплой; dashboard-page.test (23) и dashboard-theory.service.spec зелёные (сетка «Листовки», заявки на ВП из счётчиков плана); health 200.

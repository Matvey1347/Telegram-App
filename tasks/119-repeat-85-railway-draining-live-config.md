---
id: 119
title: Повтор задачи 85: на проде нет окна остановки (draining) и живой конфиг Nexeloq API не совпадает с railway.json
project: nexeloq
stage: 1
origin: agent
status: queued
order: 8
depends: []
links: повтор задачи 85; PR #90
estimate: 1
---
Проверка задачи 85 на проде (main 93c1ec12, деплой 78f5b295, SUCCESS, 2026-12-13): код в репозитории верный (`CHILD_SHUTDOWN_TIMEOUT_MS` = 25 с, `drainingSeconds: 30` в railway.json), но в Railway это не действует.
Живой конфиг сервиса Nexeloq API: builder RAILPACK, startCommand `pnpm --filter api start:prod:railway` (= `node dist/main.js`, без supervisor `start-railway.mjs`), `drainingSeconds` не задан, переменной `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` в списке переменных нет. Значит деплой по-прежнему даёт окно остановки около 0 с, а supervisor с таймаутом 25 с вообще не запускается.
Нужно (действия в Railway делает координатор/владелец, это не код): выставить `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` на сервисе Nexeloq API; решить, какой источник правды (railway.json: DOCKERFILE + start-railway.mjs, или RAILPACK + `start:prod:railway`), и свести к нему живой конфиг; если остаётся RAILPACK, перенести graceful shutdown (ожидание до 25 с) в `apps/api` (main.ts), а не в supervisor. Приёмка: после деплоя `get-service-config` показывает draining 30 с (или переменную в списке), а в логах остановки видно ожидание завершения шага.

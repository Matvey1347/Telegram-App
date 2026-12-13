---
id: 119
title: Повтор задачи 85: на проде Railway нет draining и живой конфиг расходится с railway.json
project: nexeloq
stage: 1
origin: agent
status: queued
order: 9
depends: []
links: повтор задачи 85; PR #90
estimate: 2
---
Повтор задачи 85. Проверка на проде 2026-12-13 (деплой 0e930944, a4c81ff0 пропущен как SKIPPED; оба содержат правки PR #90): в живой конфигурации сервиса Nexeloq API (проект «ALL API», production) нет `drainingSeconds` и нет переменной `RAILWAY_DEPLOYMENT_DRAINING_SECONDS`; builder живой RAILPACK, startCommand `pnpm --filter api start:prod:railway` = `node dist/main.js`, то есть supervisor `scripts/deployment/start-railway.mjs` с таймаутом 25 с на проде не запускается, а `railway.json` (DOCKERFILE, drainingSeconds 30) живой конфиг не определяет. Нужно: свести к одному источнику (либо реально применить railway.json, либо перенести draining и startCommand в живой конфиг), выставить draining 30 с, проверить в Railway после деплоя (get-service-config) и убедиться, что shutdown-supervisor используется. Сценарий приёмки: после деплоя живой конфиг показывает draining 30 с и ту же команду запуска, что в репозитории; логи остановки старого деплоя показывают SIGTERM → корректное завершение без SIGKILL.

---
id: 85
title: Railway: окно остановки при деплое около 0 с и расхождение живого конфига с railway.json
project: nexeloq
stage: 1
status: accepting
order: 8
depends: []
links: PR #90; продолжение — задача 97
estimate: 2
---
У сервиса Nexeloq API нет drainingSeconds ни в живом конфиге, ни в railway.json (по умолчанию 0 с), а scripts/deployment/start-railway.mjs убивает дочерние процессы через 10 с после SIGTERM. Деплой может оборвать шаг посреди вызова в Telegram (публикации!). Живой конфиг: RAILPACK и `pnpm --filter api start:prod:railway`; railway.json: DOCKERFILE и start-railway.mjs; расхождение выяснить и свести к одному источнику. Решение координатора: переменная сервиса RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30 выставляется координатором при ближайшем деплое, таймаут в start-railway.mjs поднять до 25 с; PR с кодом/конфигом и проверкой в Railway. Критичный путь публикаций: деплой не должен прерывать отправку.

проверено: 2026-12-14 UTC, версия bc9ebe1ab9875b93af63994c3bc68242412a548d (Railway deployment a5acc5ea, SUCCESS). `railway.json` содержит `drainingSeconds: 30` и применяется (configFile `/railway.json`: выполнен preDeployCommand, supervisor `start-railway.mjs` запущен как pid 1); `CHILD_SHUTDOWN_TIMEOUT_MS` = 25 с. При выкладке предыдущий контейнер (b57a5896) получил SIGTERM в 01:09:55 и был удалён в 01:10:27, то есть через ~32 с, а не мгновенно, что соответствует окну 30 с. Тестовые данные не создавались. Замечание: поля сервиса в панели Railway (RAILPACK, `pnpm --filter api start:prod:railway`) по-прежнему отличаются от `railway.json`; рабочим источником является `railway.json`, переменной RAILWAY_DEPLOYMENT_DRAINING_SECONDS у сервиса нет и не требуется.

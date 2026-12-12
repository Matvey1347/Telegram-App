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

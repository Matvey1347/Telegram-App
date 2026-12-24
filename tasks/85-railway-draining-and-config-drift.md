---
id: 85
title: Railway: окно остановки при деплое около 0 с и расхождение живого конфига с railway.json
project: nexeloq
stage: 1
status: done
order: 8
depends: []
links: PR #90, PR #337, продолжение — задача 97
estimate: 2
---
У сервиса Nexeloq API нет drainingSeconds ни в живом конфиге, ни в railway.json (по умолчанию 0 с), а scripts/deployment/start-railway.mjs убивает дочерние процессы через 10 с после SIGTERM. Деплой может оборвать шаг посреди вызова в Telegram (публикации!). Живой конфиг: RAILPACK и `pnpm --filter api start:prod:railway`; railway.json: DOCKERFILE и start-railway.mjs; расхождение выяснить и свести к одному источнику. Решение координатора: переменная сервиса RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30 выставляется координатором при ближайшем деплое, таймаут в start-railway.mjs поднять до 25 с; PR с кодом/конфигом и проверкой в Railway. Критичный путь публикаций: деплой не должен прерывать отправку.

Проверка 2026-12-14 UTC. Рабочий деплой `3df04a41` (`e4cc2a04`) использует `/railway.json`, сборку `DOCKERFILE`, запуск через `node scripts/deployment/start-railway.mjs` и `drainingSeconds: 30`. Отдельная переменная `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` отсутствует. API вернул HTTP 200. В логах предыдущих остановок `b57a5896` и `ac0eb322` записан SIGTERM. При первой проверке `b57a5896` был удалён примерно через 32 с после сигнала.

Локально дочерний процесс завершил начатую операцию через 11 с после SIGTERM под действующим супервизором. Регрессии планировщика и журнала отправок прошли на изолированной PostgreSQL. В проверенных остановках Railway журнал не показал Telegram-отправки, которая началась до SIGTERM и завершилась после него. Приёмка остаётся открытой до подтверждения такой публикации на разрешённом тестовом канале. Тестовые данные на проде не создавались.

### Приёмка — 2026-12-20

API, веб и Groshly health вернули версию `9cddd5fc16885cb88495f2ecc705901e21231f0c`; коммит `d032dfe2a739f5bb4200e88737447ee071951a51` с конфигурацией является её предком. В `railway.json` задано `drainingSeconds: 30` и запуск через `scripts/deployment/start-railway.mjs`. Локально `node --test scripts/deployment/shutdown-timing.test.mjs` прошёл 3 из 3 проверок: дочерним процессам даётся 25 секунд, принудительное завершение происходит до конца окна Railway. Принято по acceptance-local-first: конфиг `drainingSeconds=30` + shutdown-timing 3/3 + локальная проверка 11 с после SIGTERM + регрессии планировщика и журнала; публикация, прерванная реальным деплоем, на проде не проверялась (деплой на проде ради теста запрещён).

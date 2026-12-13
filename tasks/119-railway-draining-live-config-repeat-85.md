---
id: 119
title: Повтор задачи 85: на проде Railway нет окна остановки (draining) и живой конфиг расходится с railway.json
project: nexeloq
stage: 1
origin: agent
status: queued
order: 9
depends: []
links: повтор задачи 85; PR #90
estimate: 1
---
Повтор задачи 85. Проверка на проде (деплой 78f5b295, main 93c1ec12, 2026-12-13 UTC) показала, что код из PR #90 в main есть (railway.json: drainingSeconds 30; shutdown-timing.mjs: 25 с), но живой сервис Nexeloq API (Railway) его не применяет:
- в списке переменных сервиса нет RAILWAY_DEPLOYMENT_DRAINING_SECONDS, в живом конфиге нет drainingSeconds (окно остановки 0 с);
- живой конфиг: билдер RAILPACK, startCommand `pnpm --filter api start:prod:railway` (это `node dist/main.js`), а не DOCKERFILE и `start-railway.mjs`; то есть railway.json не источник правды, а супервизор с таймаутом 25 с в проде не запускается;
- в staged-изменениях только preDeployCommand и TELEGRAM_AVATAR_EMOJI_OWNER_USER_ID.
Нужно (решение владельца/координатора, правка настроек Railway): выставить RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30 (или drainingSeconds в живой конфигурации), свести builder/startCommand к одному источнику (railway.json или дашборд, не оба), после деплоя проверить через get-service-config и список переменных; затем вернуть задачу 85 на проверку. Ограничение: деплой не в окне ±30 минут от публикаций.

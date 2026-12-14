---
id: 119
title: Повтор задачи 85: живой Railway-сервис Nexeloq API не получил draining и расходится с railway.json
project: nexeloq
stage: 1
origin: agent
status: ready
order: 8
depends: []
links: повтор задачи 85; PR #90
estimate: 1
---
Проверка задачи 85 на проде 2026-12-14 (деплой main 73011a79, на проде SHA с кодом задачи 85 есть): код и railway.json в main верные (`drainingSeconds: 30`, таймаут детей 25 с), но живой сервис «Nexeloq API» (проект Nexeloq Backend) их не использует:

- в живом конфиге нет `drainingSeconds`, переменной `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` среди переменных сервиса нет;
- живой билдер RAILPACK, startCommand `pnpm --filter api start:prod:railway` (= `node dist/main.js`), а не `node scripts/deployment/start-railway.mjs` из railway.json, значит таймаут 25 с в супервизоре на проде не работает;
- в staged-изменениях сервиса висит нерозданный патч (preDeployCommand, TELEGRAM_AVATAR_EMOJI_OWNER_USER_ID).

Приёмка: в живом конфиге сервиса виден draining 30 с (переменная или поле), а startCommand/builder совпадают с railway.json (или railway.json приведён к живому и документирован один источник); после ближайшего деплоя в логах остановки нет обрыва шага. Изменение настроек сервиса делает координатор.

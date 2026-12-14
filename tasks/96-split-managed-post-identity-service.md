---
id: 96
title: Вынести reconcile() из telegram-managed-post-identity.service.ts (797 строк при лимите 800)
project: nexeloq
stage: 1
origin: coordinator
status: in_progress
order: 17
depends: [86]
links: предложение R86 (PR #95)
estimate: 3
---
Файл `telegram-managed-post-identity.service.ts` 797 строк при жёстком пределе 800; следующая правка сверки упрётся в него, а агенту приходится читать его целиком (порядка 10 тыс. токенов на задачу). Вынести `reconcile()` с вспомогательными методами в отдельный сервис (~300 строк), поведение не менять, тесты без правки ожиданий, `pnpm architecture:check` без повышения порогов, базовый потолок файла снизить. Дедлайн-регрессии до и после. Запускать после слияния #95.

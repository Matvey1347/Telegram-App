---
id: 112
title: Веб: ошибка потокового действия (не-200 до начала потока) показывается сырым JSON и теряет code/details
project: nexeloq
stage: 1
status: in_progress
order: 20
depends: []
links: найдено R27 при ревью PR #115; нужно до шага 6в
estimate: 2
---

`apps/web/src/lib/http/api-progress.ts`: при не-200 ответе потока `throw` внутри `try` ловился собственным `catch`, пользователь видел сырой JSON, а `code` и `details` терялись.

Исправление в общем слое: `ApiStreamError` (message, status, code, details, correlationId). Потребители потоков не меняются.

Регрессии: `apps/web/src/lib/http/api-progress.test.ts`.

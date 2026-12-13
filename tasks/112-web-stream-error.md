---
id: 112
title: Веб: ошибка потокового действия (не-200 до начала потока) показывается сырым JSON и теряет code/details
project: nexeloq
stage: 1
status: accepting
order: 20
depends: []
links: найдено R27 при ревью PR #115; PR #181 (cf661f85, b3ede19b); nexeloq Vercel READY на 524d0864; ApiStreamError в apps/web/src/lib/http/api-progress.ts, тест api-progress.test.ts. Приёмка агентом не выполнена
estimate: 2
---

`apps/web/src/lib/http/api-progress.ts`: при не-200 ответе потока `throw` внутри `try` ловился собственным `catch`, пользователь видел сырой JSON, а `code` и `details` терялись.

Исправление в общем слое: `ApiStreamError` (message, status, code, details, correlationId). Потребители потоков не меняются.

Регрессии: `apps/web/src/lib/http/api-progress.test.ts`.

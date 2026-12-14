---
id: 112
title: Веб: ошибка потокового действия (не-200 до начала потока) показывается сырым JSON и теряет code/details
project: nexeloq
stage: 1
status: done
order: 20
depends: []
links: найдено R27 при ревью PR #115; PR #181 (cf661f85, b3ede19b); nexeloq Vercel READY на 524d0864; ApiStreamError в apps/web/src/lib/http/api-progress.ts, тест api-progress.test.ts. проверено: 2026-12-14 UTC, версия 8afb6dae (Vercel prod nexeloq READY; содержит cf661f85 и b3ede19b), vitest api-progress.test.ts и telegram-channels-workspace-utils.test.ts зелёные (ApiStreamError несёт message/status/code/details/correlationId, сырой JSON не показывается); живой не-200 потока на проде не воспроизводился (безопасного способа нет), тестовых данных не создавалось
estimate: 2
---

`apps/web/src/lib/http/api-progress.ts`: при не-200 ответе потока `throw` внутри `try` ловился собственным `catch`, пользователь видел сырой JSON, а `code` и `details` терялись.

Исправление в общем слое: `ApiStreamError` (message, status, code, details, correlationId). Потребители потоков не меняются.

Регрессии: `apps/web/src/lib/http/api-progress.test.ts`.

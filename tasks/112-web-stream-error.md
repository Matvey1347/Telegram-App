---
id: 112
title: Веб: ошибка потокового действия (не-200 до начала потока) показывается сырым JSON и теряет code/details
project: nexeloq
stage: 1
status: done
order: 20
depends: []
links: найдено R27 при ревью PR #115; PR #181 (cf661f85, b3ede19b); nexeloq Vercel READY на 524d0864; ApiStreamError в apps/web/src/lib/http/api-progress.ts, тест api-progress.test.ts. проверено: 2026-12-13 UTC, версия web d01d43e1 (Vercel nexeloq production READY, содержит 23dbbe9a), ApiStreamError присутствует в задеплоенном api-progress.ts, регрессии api-progress.test.ts 8/8 зелёные на main e87679b7; тестовых данных не создавалось, очистка не требуется. Живой UI-сценарий под авторизацией не прогонялся (нет сессии), логика детерминирована и покрыта тестами
estimate: 2
---

`apps/web/src/lib/http/api-progress.ts`: при не-200 ответе потока `throw` внутри `try` ловился собственным `catch`, пользователь видел сырой JSON, а `code` и `details` терялись.

Исправление в общем слое: `ApiStreamError` (message, status, code, details, correlationId). Потребители потоков не меняются.

Регрессии: `apps/web/src/lib/http/api-progress.test.ts`.

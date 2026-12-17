---
id: 270
title: PWA и сайт запоминают последнюю открытую страницу и открывают её при запуске
project: nexeloq
stage: 1
status: in_progress
order: 270
depends: [261]
origin: owner
estimate: 1
---
Запрос владельца 2026-12-17: запоминать последнюю открытую страницу и открывать при новом запуске приложения (PWA и сайт).

Срез 1 (этот PR): `lib/last-page.ts` (allowlist внутренних маршрутов, правило «чистый запуск»), `hooks/use-last-page-memory.ts` в AppShell. Путь (без query) хранится в cookie R261 (`rtab_lastpage_<workspaceId>`). Запуск `/` или `/?source=pwa` без deep link/Mini App/auth-параметров → `router.replace` на сохранённый путь один раз за запуск (sessionStorage + флаг загрузки: цикла нет). Приоритет: deep link > сохранённая страница > по умолчанию. Login/error/онбординг не в allowlist, не сохраняются.

Follow-up (срез 2): проверка прав/существования маршрута до редиректа (сейчас недоступная страница покажет свой 404/нет доступа), убрать кадр дашборда из SSR (серверный редирект по cookie в middleware), consumer Finance (Groshly) отдельно.

Приёмка (локально): открыть /ad-sales/deals, закрыть вкладку, открыть `/` — откроется /ad-sales/deals; `/?startapp=x` и `/trash` остаются как есть; в другом workspace — дашборд.

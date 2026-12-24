---
id: 9161
title: Единый UX сохранения в модалках: Nexeloq Telegram: каналы (часть 2: sync-scope, economics, reimport-delete, system-bot, traffic-attribution, hypotheses, export)
project: nexeloq
stage: 2
status: done
order: 9161
depends: [218]
origin: owner
estimate: 3
---
Продолжение задачи 218 (первый PR: настройки и оформление канала). Те же правила (docs/design-system/FORM_PATTERNS.md, задача 210): лоадер в теле, футер disabled, один алерт, закрытие при успехе, при ошибке окно с данными.

Окна в `apps/web/src/components/features/telegram/telegram/`: `channel-sync-scope-modal.tsx` (синхронизация с прогрессом: один результат-алерт, без loading-тоста), `channel-economics-editor.tsx`, `channel-reimport-delete-modal.tsx` (startOperation), `channel-system-bot-access-modal.tsx`, `channel-traffic-attribution-modal.tsx`, `content-hypotheses-modal.tsx`, `telegram-channel-export-modal.tsx`. Read-only: `channel-analytics-sync-status.tsx`, `invite-link-preview-modal.tsx`. Кнопки действий выносить в `footer` Modal. Регрессионные тесты как в 218. Приёмка локально.
Также в часть 2: регистрация инвайт-ссылки в channel-presentation-settings-modal (startOperation loading-тост, embedded в настройках канала).

проверено: 2026-12-17 UTC, версия e92fb03406b61b3394700c7383293ebfbf7b9e18, на проде в области Test (канал Test 2): окно синхронизации — кнопки в футере, во время синка disabled + «Synchronization in progress…», по завершении закрылось, итог одним алертом; окно настроек канала (Economics) — Save в футере, закрылось, один алерт «Channel settings saved»; тестовых данных не создавалось

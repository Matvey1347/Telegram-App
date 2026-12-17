---
id: 234
title: "Единый UX сохранения в модалках: sync review и startLogin в telegram-account-panels (остаток 229)"
project: nexeloq
stage: 2
status: done
order: 234
depends: [229]
links: задача 229, docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: agent
estimate: 2
---
Остаток задачи 229: окна кода и синхронизации каналов в `telegram-account-panels.tsx` (sync review, startLogin) перевести на `useModalAction` + `Modal loading`, регрессионные тесты как в 229. QR, picker и inline keyboard editor сохранений не содержат.

проверено: 2026-12-17 UTC, версия a4256f84c1e6d4d4501c42d531ec7d2e89526c7f (api и web health; содержит коммит PR #658 9346503f4), vitest telegram-account-panels.test.tsx 11/11 зелёные (окно кода, sync review: loading, успех, ошибка, блокировка повторного входа); интерактивно на проде не проверялось (startLogin требует реальный телефон Telegram, тестового аккаунта нет), тестовых данных не создавалось.

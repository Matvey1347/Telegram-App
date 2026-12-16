---
id: 234
title: "Единый UX сохранения в модалках: sync review и startLogin в telegram-account-panels (остаток 229)"
project: nexeloq
stage: 2
status: blocked
order: 234
depends: [229]
links: задача 229, docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: agent
estimate: 2
---
Остаток задачи 229: окна кода и синхронизации каналов в `telegram-account-panels.tsx` (sync review, startLogin) перевести на `useModalAction` + `Modal loading`, регрессионные тесты как в 229. QR, picker и inline keyboard editor сохранений не содержат.

Блокировка: после второго раунда ревью PR #658 остались отдельный progress toast при импорте и неполное покрытие сценариев модалок; CI PR #667 не зелёный.

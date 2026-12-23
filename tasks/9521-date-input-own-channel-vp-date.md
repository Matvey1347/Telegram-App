---
id: 9521
title: "ВП «Свои каналы»: выбранная в календаре дата игнорируется"
project: nexeloq
stage: 1
status: done
order: 9493
depends: []
links: issue #1774; найдено при прод-проверке задачи 269
origin: agent
estimate: 1
---
`DateInput` при выборе дня вызывал `onChange` без `currentTarget`, а форма «Свои каналы» читает `event.currentTarget.value`: поле показывало новую дату, пост планировался на прежнюю.

Приёмка: выбрать в календаре другую дату в новом продвижении «Свои каналы» — `scheduledAt` в запросе создания на выбранную дату.

Локально: регрессионный тест `cross-promotion-own-targets.test.tsx` падал с TypeError до исправления и проходит после.

проверено: 2026-12-23 UTC, версия web 13c4947cb566b51e8d249c0705c50030ecc5f870 (API 1465c0cefec05df1dc8bef7f28275b3df9a0820a), прод, workspace Test под Test Agent: в новом продвижении «Свои каналы» (Test 2 → Test Hi Bot) дата 24.12.2026 заменена в календаре на 28.12.2026, в запросе создания `cross-promotion-plans/schedule-jobs` все `scheduledAt` = 2026-12-28T01:27:00.000Z (28.12 02:27 Europe/Warsaw). Запрос перехвачен и отменён в браузере: тестовые записи не создавались.

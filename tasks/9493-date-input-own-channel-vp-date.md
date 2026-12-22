---
id: 9493
title: "ВП «Свои каналы»: выбранная в календаре дата игнорируется"
project: nexeloq
stage: 1
status: accepting
order: 9493
depends: []
links: issue #1774; найдено при прод-проверке задачи 269
origin: agent
estimate: 1
---
`DateInput` при выборе дня вызывал `onChange` без `currentTarget`, а форма «Свои каналы» читает `event.currentTarget.value`: поле показывало новую дату, пост планировался на прежнюю.

Приёмка: выбрать в календаре другую дату в новом продвижении «Свои каналы» — `scheduledAt` в запросе создания на выбранную дату.

Локально: регрессионный тест `cross-promotion-own-targets.test.tsx` падал с TypeError до исправления и проходит после.

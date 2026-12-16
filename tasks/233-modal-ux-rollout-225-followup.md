---
id: 233
title: Единый UX сохранения в модалках: остаток задачи 225 (встроенное создание ссылки, промо отправка боту)
project: nexeloq
stage: 2
status: queued
order: 233
depends: [225]
links: задача 225 (PR 638), задача 210
origin: owner
estimate: 1
---
Остаток серии 225: `own-promotion-invite-links.tsx` (встроенное окно «Create channel tracking link» через общий `TelegramInviteLinkCreateInline`), решение по «Send to bot» внутри формы промо (сейчас кнопка со своим состоянием, окно целиком не блокируется), регрессии для hypothesis-form-modal и folder-form-modal, приёмка локально в превью (телефон и десктоп).

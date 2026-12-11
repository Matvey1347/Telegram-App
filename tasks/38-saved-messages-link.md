---
id: 38
title: Saved messages: лишние поля и старая ссылка в Telegram
project: nexeloq
stage: 1
status: queued
order: 98
depends: [5]
links: 
estimate: 3
---
В модалке saved messages убрать каналы (если видно network) и last update. Баг: после смены ссылки одиночной хитрости в channels info (внешние и внутренние) интерфейс пишет «всё правильно», а в Telegram уходит старая нерабочая ссылка. Близко к задаче 5 (шаблоны CRM): проверить общий источник текста.

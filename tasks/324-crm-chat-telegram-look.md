---
id: 324
title: CRM — чат как в Telegram: цитата ответа, обои, стеклянная панель ввода
project: nexeloq
stage: 1
status: in_progress
order: 324
depends: []
links: слова владельца 2026-12-20
origin: owner
estimate: 3
---

Привести чат CRM к виду Telegram iOS (тёмная и светлая тема, 390 px):
1. Цитата ответа в пузыре: акцентная полоса слева, обрезка по трём строкам,
   раскрытие или переход к исходному сообщению.
2. Обои области сообщений: собственный лёгкий SVG-узор (не файлы Telegram),
   токены в `telegram-chat-colors.module.css`.
3. Нижняя панель ввода в стиле Liquid/Light Glass: плавающая, blur+saturate,
   фоллбек без backdrop-filter, reduced-transparency, safe-area.

Поведение отправки, черновиков, эмодзи и вложений не меняется. API не меняется.

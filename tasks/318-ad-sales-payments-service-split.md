---
id: 318
title: Вынести методы платежей из TelegramAdSalesService
project: nexeloq
stage: 1
status: accepting
order: 318
depends: [306]
links: координатор 2026-12-20; issue #1064; PR #1065
origin: coordinator
estimate: 1
---

Рефакторинг без изменения поведения. Перенести методы платежей в отдельный сервис,
сохранив публичный интерфейс, авторизацию и границы транзакций. Проверить существующими
тестами API и PostgreSQL без изменения ожиданий.

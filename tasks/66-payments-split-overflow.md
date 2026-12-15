---
id: 66
title: payments.ts: разрезать файл и отвечать 400 на переполнение суммы
project: nexeloq
stage: 1
origin: agent
status: done
order: 41
depends: [3]
links: issue #373, остатки ревью PR #37 (R3b)
estimate: 2
---
Остатки Opus-ревью #37: (1) apps/api payments.ts (domains/growth ad sales) вырос до 530 строк, выше порога 500: вынести когерентную часть в отдельный файл, порог не поднимать, ARCHITECTURE baseline не расширять. (2) Сумма 1e35 проходит DTO, PostgreSQL падает numeric overflow, ответ PrismaClientKnownRequestError вместо 400: добавить верхнюю границу в fitsMoneyColumn/DTO и регрессию на PG. Запускать после мержа #37 и #26.
проверено: 2026-12-15 UTC, версия API 8c2b4f5ca2fd41491252f73491c6d49bcf4ec41d (содержит #374, bf845e08), web 8453bc85; telegram-ad-sales-payments.ts теперь 452 строки (< 500, войд-логика вынесена в telegram-ad-sales-payment-void.ts); на проде POST /telegram-ad-sales/<несуществующая продажа>/payments с суммой 1e35, 10^35 и 39 девятками в рабочей области владельца возвращает 400 с сообщением «amount must be less than 1e35 in absolute value…» вместо PrismaClientKnownRequestError; тестовых данных не создавалось. Preflight на один приватный канал пройден.

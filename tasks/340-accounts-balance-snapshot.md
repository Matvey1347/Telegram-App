---
id: 340
title: Счета: согласованный снимок баланса и один запрос курсов на страницу (backend-08, backend-13)
project: nexeloq
stage: 1
origin: agent
status: accepting
order: 340
depends: [334]
links: аудит 2026-12-20: docs/audits/2026-12-20-backend.md backend-08, backend-13
estimate: 4
---

# Счета: согласованный снимок баланса и один запрос курсов на страницу (backend-08, backend-13)

## Находки

- backend-08 (medium, correctness): `accounts/accounts.service.ts:111,124,133,197`. Три `groupBy` через `Promise.all` читают разные моменты: общий остаток двух счетов временно растёт или падает на сумму перевода.

- backend-13 (medium, performance): `accounts.service.ts:72,82`, `common/currency-conversion.service.ts:162,177,307,328`. Список без displayCurrency вызывает `convertCurrency` в цикле, каждая пара запускает отдельный `SELECT DISTINCT ON` по ExchangeRate.

## Что исправить

- backend-08: агрегаты в одном снимке RepeatableRead или одном SQL. До 150 строк.

- backend-13: один источник курсов на страницу при первой реальной конвертации. До 90 строк. Вместе около 240 строк.

## Регрессионный тест

- PostgreSQL, два соединения и барьер между чтениями: итог по валюте постоянен; число SQL-запросов на 0, 1 и 20 счетах; пропущенный курс и вторичная валюта.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально: список из 20 счетов USD при основной PLN даёт один запрос курсов; перевод во время чтения не меняет итог. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

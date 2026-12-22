---
id: 9301
title: Ad-sales контракт: pricing/quote (STRUCT-05)
project: nexeloq
stage: 2
status: done
order: 10320
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-05
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-05. Файлы: packages/shared/src/types/telegram-ad-sales.ts:94,165.

Шаг: `telegram-ad-sales-pricing.ts` — pricing/quote; старый файл реэкспортирует; поля и значения не менять.

Тесты до/после: Typecheck API и web, contract fixtures, сериализация платежей/денежных полей до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Результат

- Код: PR #1560 (коммит 7d2cb9795), на проде в деплое a1c881c45.
- Перепроверено 2026-12-22 на `main`: тесты pricing/quote/платежей, typecheck shared, API и web, `architecture:check` проходят; все 39 объявлений контракта совпадают с прежними, 6 перенесённых реэкспортируются.
- Тип проверки: дымовая (перенесены только типы, поведение не меняется).
- проверено: 2026-12-22 UTC, версия c103f6e866b79e66eadb5dbf80e40f5160dcc0d5 (содержит 7d2cb9795): дымовая на проде под Test Agent в workspace Test — `POST /telegram-ad-sales/quotes/preview` по двум каналам (CPM и FIXED) вернул 201; `targetCpm`, `recommendedPrice`, `minimumPrice` — строки, `currency` USD, фиксированная цена 12.5 возвращена как "12.5" (на канале с данными). Данные не создавались, очищать нечего. UI не проверялся: перенесены только типы.

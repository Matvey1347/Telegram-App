---
id: 9302
title: Ad-sales контракт: advertisers/контакты (STRUCT-05)
project: nexeloq
stage: 2
status: done
order: 10330
depends: [9301]
links: docs/audits/2026-12-20-structure.md STRUCT-05
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-05. Файлы: packages/shared/src/types/telegram-ad-sales.ts:394,535.

Шаг: `telegram-ad-sales-advertisers.ts` — контакты и задачи; реэкспорт.

Тесты до/после: Typecheck API/web, fixtures до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Результат

- Код: PR #1626 (коммит 7e964053c): контакты, задачи и карточка рекламодателя перенесены в `telegram-ad-sales-advertisers.ts`, старый файл реэкспортирует (528 → 424 строки). Регрессия сериализации карточки — `telegram-ad-sales.service.spec.ts`.
- Перепроверено 2026-12-22 на `main`: typecheck shared, API и web, тесты `telegram-ad-sales.service.spec` и `sales-crm`, `architecture:check` проходят; 33 объявления контракта совпадают с прежними.
- Проверка прода: дымовая (перенесены только типы, поведение не меняется) — открыть карточку рекламодателя в workspace `Test`.
проверено: 2026-12-22 17:05 UTC, версия c103f6e866b79e66eadb5dbf80e40f5160dcc0d5, дымовая проверка прода в workspace Test под Test Agent: CRM открывается, карточка клиента «zz307test» («О клиенте») открывается на 1280 и 390px без ошибок API и горизонтальной прокрутки; GET /telegram-ad-sales/advertisers/search и /advertisers/:id отвечают 200, в карточке есть contacts, tasks, activities и денежные поля (у этого клиента contacts и tasks пустые). Здоровье API и web — тот же SHA, он содержит 7e964053c. Ничего не создавалось.

---
id: 9302
title: Ad-sales контракт: advertisers/контакты (STRUCT-05)
project: nexeloq
stage: 2
status: accepting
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

- Код: PR #1626 (коммит 7e964053c): контакты, задачи и карточка рекламодателя перенесены в `telegram-ad-sales-advertisers.ts`, старый файл реэкспортирует (538 → 424 строки). Регрессия сериализации карточки — `telegram-ad-sales.service.spec.ts`.
- Перепроверено 2026-12-22 на `main`: typecheck shared, API и web, тесты `telegram-ad-sales.service.spec` и `sales-crm`, `architecture:check` проходят; 33 объявления контракта совпадают с прежними.
- Проверка прода: дымовая (перенесены только типы, поведение не меняется) — открыть карточку рекламодателя в workspace `Test`.

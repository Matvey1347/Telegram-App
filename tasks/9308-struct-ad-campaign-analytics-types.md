---
id: 9308
title: Ad campaigns типы: analytics (STRUCT-12)
project: nexeloq
stage: 2
status: done
order: 10390
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-12
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-12. Файлы: apps/web/src/lib/api-types/growth/ad-campaigns.ts:83,146,226.

Шаг: `ad-campaign-analytics.ts` (input/summary/history), `ad-campaigns.ts` реэкспортирует; сверить с shared contracts, второй вариант не делать.

Тесты до/после: Typecheck web/API, fixtures ответа, nullable-поля, точность денежных показателей до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Результат (2026-12-22)

Влито PR #1561 (722d76c93). Локальная приёмка на main 5b15bd007: перенос без потери строк,
в packages/shared второго варианта типов нет; web и API typecheck, web-тесты `ad-campaign`,
jest `ad-campaign-analytics`, `pnpm architecture:check` прошли; источник 139 строк, новый файл 197.
UI не менялся. Осталась дымовая проверка прода.

проверено: 2026-12-22 UTC, версия 7e964053c7878f4373703d736227f8388eccc4eb (содержит 722d76c93), preflight пройден; прод API под Test Agent в workspace Test: создана реклама ZZ-9308-20261222 (cmxyq8azy001g0cldbbmnm7s9, цена 0), analytics-input, чтение campaign / analytics-summary / analytics / admission-view-analytics / retention / performance-summary — 200, nullable-поля null, денежные поля прежнего вида; реклама удалена (GET 404, список пуст). Ненулевые суммы и веб-UI на проде не проверялись: изменены только типы.

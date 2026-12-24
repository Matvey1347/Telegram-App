---
id: 9296
title: Cross-promotion plans: baseline и чистые преобразования (STRUCT-13)
project: nexeloq
stage: 2
status: done
order: 10270
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-13
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-13. Файлы: apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plans.service.ts:72,111,204.

Шаг: Сначала характеристические тесты mergeHistorical (успех/ошибка, разные workspace, конфликт версий, откат); затем только чистые преобразования в отдельный файл. Фасад, workspace и транзакционные границы не трогать.

Тесты до/после: Тесты baseline до переноса и после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 15:44 UTC (дымовая проверка), api, web и Groshly health отдают e0af4f3e4dabba3339debc5618db741ebf754f68 (содержит 8ab75d275, PR #1459), Nexeloq и Groshly открываются (HTTP 200). Данные на проде не создавались.

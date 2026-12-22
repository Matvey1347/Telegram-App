---
id: 9289
title: Toast: хук useOperationEntries — шаг 2 (STRUCT-26)
project: nexeloq
stage: 2
status: accepting
order: 10200
depends: [9288]
links: docs/audits/2026-12-20-structure.md STRUCT-26
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-26. Файлы: apps/web/src/providers/toast-provider.tsx:162,178,221,501.

Шаг: Вынести `useOperationEntries` (transitions/timers). Риск потерянного прогресса и утечки timers.

Тесты до/после: Те же тесты toast, плюс тест очистки timers при unmount.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

---
id: 9295
title: App shell: useGlobalRefresh — шаг 2 (STRUCT-19)
project: nexeloq
stage: 2
status: accepting
order: 10260
depends: [9294]
links: docs/audits/2026-12-20-structure.md STRUCT-19
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-19. Файлы: apps/web/src/components/layout/app-shell.tsx:141,157,233.

Шаг: Вынести `useGlobalRefresh` (существующая логика refresh); визуальный shell без изменений.

Тесты до/после: Refresh success/failure до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

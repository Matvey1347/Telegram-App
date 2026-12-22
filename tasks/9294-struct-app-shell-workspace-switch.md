---
id: 9294
title: App shell: useWorkspaceSwitch — шаг 1 (STRUCT-19)
project: nexeloq
stage: 2
status: in_progress
order: 10250
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-19
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-19. Файлы: apps/web/src/components/layout/app-shell.tsx:61,83,127.

Шаг: Хук `useWorkspaceSwitch` (запросы, очистка, переключение); порядок очистки не менять.

Тесты до/после: До и после: переключение workspace, сброс cache, отказ запроса, отсутствие утечек данных между workspace.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

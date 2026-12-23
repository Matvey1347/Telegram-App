---
id: 9294
title: App shell: useWorkspaceSwitch — шаг 1 (STRUCT-19)
project: nexeloq
stage: 2
status: done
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

Дымовая проверка прода 2026-12-22: health API `dbffaccd`, web `28e0c70f`, Groshly `b8966faf` — все содержат коммит `67560349` (PR #1492, merge `05df8da7`); `/`, `/login` Nexeloq и Groshly отвечают 200. Вход не выполнялся, данные на проде не создавались.

проверено: 2026-12-22 (UTC), API 0f97a7b44, web b8966faf2, прод, workspace `Test`, Test Agent. Код #1492 в обеих версиях. Локально `app-shell-workspace.test.tsx` (переключение, очистка) и `architecture:check` зелёные; дымовая: вход и данные workspace загружаются, ошибок страницы нет. Само переключение на проде не проверялось: у Test Agent один workspace.

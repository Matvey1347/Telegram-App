---
id: 9288
title: Toast: mapOperationToastItems — шаг 1 (STRUCT-26)
project: nexeloq
stage: 2
status: accepting
order: 10190
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-26
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-26. Файлы: apps/web/src/providers/toast-provider.tsx:268,306.

Шаг: Вынести чистый `mapOperationToastItems`; `ToastProvider`, `ToastStack` и публичные hooks сохранить.

Тесты до/после: До и после: дедупликация, dismiss timers, отмена операции, прогресс, unmount.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

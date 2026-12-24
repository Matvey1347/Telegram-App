---
id: 9313
title: Locale en/common: feedback (STRUCT-18)
project: nexeloq
stage: 2
status: done
order: 10440
depends: [9312]
links: docs/audits/2026-12-20-structure.md STRUCT-18
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-18. Файлы: apps/web/src/i18n/locales/en/common.ts.

Шаг: `common-feedback.ts`.

Тесты до/после: То же сравнение дерева ключей.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

Дымовая проверка прода 2026-12-22 17:05 UTC: web/groshly health c103f6e86, api 1edfd6aad — оба содержат merge #1679 (75319c379); nexeloq.com, /login и groshly.nexeloq.com отвечают 200. Данные на проде не создавались.

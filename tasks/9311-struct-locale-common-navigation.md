---
id: 9311
title: Locale en/common: navigation (STRUCT-18)
project: nexeloq
stage: 2
status: in_progress
order: 10420
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-18
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-18. Файлы: apps/web/src/i18n/locales/en/common.ts.

Шаг: `common-navigation.ts`, итоговый объект собирается как прежде; сопоставить ключи ru и других языков; продуктовые слова между продуктами не переносить.

Тесты до/после: Тест равенства дерева ключей/значений и interpolation до/после, locale typecheck.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

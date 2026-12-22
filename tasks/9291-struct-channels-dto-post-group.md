---
id: 9291
title: DTO каналов: post-group.dto (STRUCT-14)
project: nexeloq
stage: 2
status: accepting
order: 10220
depends: [9290]
links: docs/audits/2026-12-20-structure.md STRUCT-14
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-14. Файлы: apps/api/src/domains/telegram/telegram-channels/dto.ts:238,339.

Шаг: `dto/post-group.dto.ts`: перенос без правок, реэкспорт.

Тесты до/после: ValidationPipe tests до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

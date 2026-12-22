---
id: 9290
title: DTO каналов: channel.dto (STRUCT-14)
project: nexeloq
stage: 2
status: accepting
order: 10210
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-14
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-14. Файлы: apps/api/src/domains/telegram/telegram-channels/dto.ts:30,143.

Шаг: `dto/channel.dto.ts`: перенос без семантических правок, реэкспорт из `dto.ts`, декораторы сохранить.

Тесты до/после: ValidationPipe tests до/после: обязательность, вложенные DTO, преобразование, отказ на неверных данных.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

Код уже влит в main PR #1410 (dto/channel.dto.ts, реэкспорт из dto.ts, channel.dto.spec.ts); повторного переноса не требуется.

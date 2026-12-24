---
id: 9320
title: Cross-promotion контракт: save-report (STRUCT-28)
project: nexeloq
stage: 2
status: backlog
order: 11050
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-28
origin: agent
estimate: 1
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-28. Файлы: packages/shared/src/types/cross-promotion-plans.ts:155,163.

Шаг: cross-promotion-save-report.ts, реэкспорт из старого пути; сериализацию и ownership не менять. При runtime-изменениях — за gate. Аудит рекомендует отложить: перед стартом доказать потребность (боль сопровождения, конкретный потребитель); иначе закрыть как не нужное.

Тесты до/после: Typecheck и fixtures save-report с пропусками, compatibility imports.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Статус backlog: диспетчер не запускает; перевести в queued только после доказанной потребности.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

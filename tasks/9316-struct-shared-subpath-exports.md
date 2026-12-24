---
id: 9316
title: shared index: subpath exports (STRUCT-02)
project: nexeloq
stage: 2
status: backlog
order: 11010
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-02
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-02. Файлы: packages/shared/src/index.ts:1,80,106.

Шаг: Subpath exports types/telegram, types/finance, types/growth при сохранении корневого entrypoint и всех типов; по одному subpath на PR. Аудит рекомендует отложить: перед стартом доказать потребность (боль сопровождения, конкретный потребитель); иначе закрыть как не нужное.

Тесты до/после: Сборка пакета, typecheck API/web/standalone, проверка runtime exports до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Статус backlog: диспетчер не запускает; перевести в queued только после доказанной потребности.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

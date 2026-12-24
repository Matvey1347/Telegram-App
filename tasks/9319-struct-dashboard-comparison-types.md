---
id: 9319
title: Dashboard insights: comparison types (STRUCT-25)
project: nexeloq
stage: 2
status: backlog
order: 11040
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-25
origin: agent
estimate: 1
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-25. Файлы: packages/shared/src/types/dashboard-insights.ts:96,166,199.

Шаг: dashboard-comparison.ts с реэкспортом, вычислительную политику в shared не выносить. Аудит рекомендует отложить: перед стартом доказать потребность (боль сопровождения, конкретный потребитель); иначе закрыть как не нужное.

Тесты до/после: Сборка контракта, typecheck потребителей, fixtures comparison с валютами.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.


Статус backlog: диспетчер не запускает; перевести в queued только после доказанной потребности.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

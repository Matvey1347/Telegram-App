---
id: 9348
title: Cross-promotion placement store: чистые mappers (STRUCT-30)
project: nexeloq
stage: 2
status: accepting
order: 12190
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-30
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-30. Файлы: apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-placement.store.ts:53,183.

Шаг: `cross-promotion-placement-mappers.ts` только для идентифицированных чистых преобразований; транзакции, claims и CAS не трогать.

Тесты до/после: Revision conflict, атомарный claim, retry, частичная ошибка + PUBLICATION_RELIABILITY.md до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

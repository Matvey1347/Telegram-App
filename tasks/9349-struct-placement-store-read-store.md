---
id: 9349
title: Cross-promotion placement store: ReadStore (STRUCT-30)
project: nexeloq
stage: 2
status: accepting
order: 12200
depends: [9348]
links: docs/audits/2026-12-20-structure.md STRUCT-30
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-30. Файлы: …cross-promotion-plan-placement.store.ts:303,334,494,539.

Шаг: `CrossPromotionPlacementReadStore` только после mapper и проверки запросов.

Тесты до/после: То же.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

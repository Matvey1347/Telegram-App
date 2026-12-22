---
id: 9336
title: Channel access: перенос recovery (STRUCT-10)
project: nexeloq
stage: 2
status: accepting
order: 12070
depends: [9335]
links: docs/audits/2026-12-20-structure.md STRUCT-10
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-10. Файлы: …telegram-channel-access.service.ts:500.

Шаг: Перенос recovery отдельной задачей после inline checker.

Тесты до/после: Baseline + PUBLICATION_RELIABILITY.md до и после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

---
id: 9335
title: Channel access: ChannelInlineAccessChecker (STRUCT-10)
project: nexeloq
stage: 2
status: accepting
order: 12060
depends: [9334]
links: docs/audits/2026-12-20-structure.md STRUCT-10
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-10. Файлы: …telegram-channel-access.service.ts:190,289.

Шаг: Выделить inline checks; существующие источники доступа и фасад переиспользовать.

Тесты до/после: Baseline-тесты + PUBLICATION_RELIABILITY.md до и после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

PR #1628. Приёмка на проде (workspace Test): в «Test Hi Bot» проверить доступ для inline-кнопок (бот-админ с правом постинга -> возможности канала возвращаются; без права -> отказ).

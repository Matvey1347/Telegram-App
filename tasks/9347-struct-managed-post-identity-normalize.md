---
id: 9347
title: Managed post identity: чистые нормализаторы (STRUCT-29)
project: nexeloq
stage: 2
status: accepting
order: 12180
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-29
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-29. Файлы: apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-identity.service.ts:74,150.

Шаг: `managed-post-identity-normalize.ts`: normalizedPlainText/primaryMessageId (≤300 строк); resolution и reconciliation остаются в фасаде.

Тесты до/после: album ids, пустой текст, ссылки, конкурентный updateIfUnchanged + PUBLICATION_RELIABILITY.md до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

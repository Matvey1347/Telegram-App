---
id: 9344
title: Bot API client: профиль (STRUCT-08)
project: nexeloq
stage: 2
status: accepting
order: 12150
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-08
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-08. Файлы: apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:32,71.

Шаг: `telegram-bot-profile-api.ts` с передачей существующего transport; фасад прежний; отправку не переносить.

Тесты до/после: Контрактные тесты HTTP payload, ошибок, таймаута, файлов до/после + PUBLICATION_RELIABILITY.md (клиент общий с transport).

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

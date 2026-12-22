---
id: 9342
title: MTProto client: фабрика invite links (STRUCT-04)
project: nexeloq
stage: 2
status: accepting
order: 12130
depends: [9341]
links: docs/audits/2026-12-20-structure.md STRUCT-04
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-04. Файлы: …telegram-mtproto.client.ts:280.

Шаг: Композиция `TelegramMtprotoInviteLinks` в тот же файл фабрик.

Тесты до/после: То же.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

---
id: 9340
title: MTProto client: baseline жизненного цикла (STRUCT-04)
project: nexeloq
stage: 2
status: done
order: 12110
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-04
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-04. Файлы: apps/api/src/telegram/shared/mtproto/telegram-mtproto.client.ts:143,242,280,356,580.

Шаг: Только тесты: вход, каналы, публикация, ошибки, закрытие соединения — фиксация жизненного цикла до wiring.

Тесты до/после: Adapter-тесты + PUBLICATION_RELIABILITY.md.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 (UTC), версия 298f1d2e1531ef1ef6d7fb530b9dee2051f91211: health API, web и Groshly отдают этот SHA, он содержит мерж PR #1665 (2423c0163); PR — только тесты (lifecycle spec, 288 строк) и файл задачи, прод-поведение не меняется; preflight ok (версия, 2 тестовых канала); architecture:check прошёл; регрессии mtproto и публикационной линии: 105 suites passed, 4 skipped, 937 tests passed, 13 skipped; lifecycle spec 15/15. Ручная прод-проверка не нужна, тестовых данных не создавалось.

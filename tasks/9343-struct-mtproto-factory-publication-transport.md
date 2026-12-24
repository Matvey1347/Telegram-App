---
id: 9343
title: MTProto client: фабрика publicationTransport (STRUCT-04)
project: nexeloq
stage: 2
status: done
order: 12140
depends: [9342]
links: docs/audits/2026-12-20-structure.md STRUCT-04
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-04. Файлы: …telegram-mtproto.client.ts:356,580.

Шаг: Композиция `publicationTransport`; транспорт публикации — самое рискованное, делать последним.

Тесты до/после: То же.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 22:22 UTC, версия 68b89ca12260ab3ef76760c11614521a6656e23b, в workspace Test под Test Agent на «Test 2» (пост с PNG, cmxz9rboo000v0cr18siuti0y, scheduled 157→158) и «Test Hi Bot» (текст, cmxz9scnr000a0cnyl6x7pnrg, scheduled 70→71): нативное MTProto-расписание, виден в удалённой очереди, правка текста на месте, перенос, verify-telegram-id, возврат в черновик (из очереди исчез), удаление (GET 404), обе очереди пусты. Немедленная публикация и удаление опубликованного не проверялись: удалить опубликованное из Telegram через приложение нечем.

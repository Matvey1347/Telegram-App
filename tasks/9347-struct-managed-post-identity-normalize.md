---
id: 9347
title: Managed post identity: чистые нормализаторы (STRUCT-29)
project: nexeloq
stage: 2
status: done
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

проверено: 2026-12-22 20:55 UTC, версия 0f97a7b44bc6d6a4fe7dc15e352a30bcb6337c78 (содержит 5ed849c05), workspace Test под Test Agent, preflight ok (2 канала). Канал Test 2: альбом из 2 фото со ссылкой в подписи и пост с `tg-post:` на него опубликованы — оба PUBLISHED/VERIFIED (ID 377+378 и 379), ссылка в Telegram ведёт на `t.me/c/3988203250/378`, повторные verify и sync статус не изменили. Локально: jest по managed-post/scheduled-tasks/publication (postgres integration без БД не проверялись) и `pnpm architecture:check` проходят. Маркер ZZ-9347-2026-12-22, посты cmxz6hkyp00eb0cos8ue8nvko и cmxz6hron00eh0cosegckzeza удалены в приложении. Остаток: сообщения 377, 378, 379 остались в канале Test 2 — приложение не удаляет опубликованный органический пост из Telegram, у системных ботов там нет права удаления; удалить вручную.

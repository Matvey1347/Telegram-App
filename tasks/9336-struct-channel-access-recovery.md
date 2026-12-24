---
id: 9336
title: Channel access: перенос recovery (STRUCT-10)
project: nexeloq
stage: 2
status: done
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

проверено: 2026-12-22 UTC, версия a815f14df9eea855f49c73dfcf51887adde34abd (содержит #1707): в workspace Test под Test Agent канал «Test Hi Bot», пост ZZ-9336-20261222 (cmxz43kxk002l0cqyjyifkj1e) поставлен в нативное расписание (TELEGRAM_NATIVE, сообщение 45), reschedule-all только по этому посту — RESCHEDULED, failedCount 0, новое сообщение 46, отправитель MTProto тот же. Затем возвращён в черновик и удалён: GET 404, в списке нет, sync показывает remoteScheduledTotal 0.

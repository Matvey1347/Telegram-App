---
id: 9332
title: Managed post publication: ManagedPostCancellationService (STRUCT-09)
project: nexeloq
stage: 2
status: accepting
order: 12030
depends: [9331]
links: docs/audits/2026-12-20-structure.md STRUCT-09
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-09. Файлы: …telegram-managed-post-publication.service.ts:416,615.

Шаг: Механический перенос отмены (≤300 строк); фасад и существующая атомарность сохраняются; большие методы — чистыми помощниками.

Тесты до/после: PUBLICATION_RELIABILITY.md до и после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Проверка (2026-12-22)

Механический перенос: `ManagedPostCancellationService` + чистые помощники в
`telegram-managed-post-return-to-draft.ts`; фасад и транзакция не изменились.
Исходный файл 589 -> 397 строк. Локально до переноса: gate PUBLICATION_RELIABILITY
зелёный; после: 880 suites / 6811 тестов, плюс managed-post и postgres-интеграции
на временной БД 735 тестов, typecheck, eslint, `architecture:check`.
Для done (прод-приёмка, класс публикации): в workspace Test запланировать пост,
вернуть в черновик, убедиться, что в Telegram очереди его нет, удалить.

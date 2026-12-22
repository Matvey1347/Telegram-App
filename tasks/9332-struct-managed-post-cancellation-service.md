---
id: 9332
title: Managed post publication: ManagedPostCancellationService (STRUCT-09)
project: nexeloq
stage: 2
status: done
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

проверено: 2026-12-22 18:56 UTC, версия e5e92345909e7a5c78e9cd305adb5dfd9c30f841 (API; web 3dc81fcc), workspace Test под Test Agent, канал «Test 2», через API прода: пост A запланирован (в очереди Telegram id 121), возвращён в черновик (очередь пуста, DRAFT, ревизия before_return_to_draft, повторный возврат даёт TELEGRAM_POST_NOT_SCHEDULED), удалён; пост B запланирован (id 122) и удалён из SCHEDULED (очередь пуста). Оба поста после удаления 404, маркера ZZ-9332 нет. Ветка onlyIfMissing на проде не проверялась.

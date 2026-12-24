---
id: 9348
title: Cross-promotion placement store: чистые mappers (STRUCT-30)
project: nexeloq
stage: 2
status: done
order: 12190
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-30
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-30. Файлы: apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-placement.store.ts:53,183.

Шаг: `cross-promotion-placement-mappers.ts` только для идентифицированных чистых преобразований; транзакции, claims и CAS не трогать.

Тесты до/после: Revision conflict, атомарный claim, retry, частичная ошибка + PUBLICATION_RELIABILITY.md до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 20:55 UTC, версия 0f97a7b44bc6d6a4fe7dc15e352a30bcb6337c78 (API; web/Groshly b8966faf2, оба содержат c53c0374d). Preflight --required-channels 2 ok. Локально: jest cross-promotion-plans + telegram-publication зелёные, architecture:check ok, store 746 → 684 строк. Прод, workspace Test, Test Agent, маркер ZZ-9348-2212, план cps2e10fde3839bd927f5519d на оба тестовых канала: повтор с тем же Idempotency-Key принят (202/202, один план); 4 поста запланированы; два одновременных переноса времени — 200 и 409; перенос и replace-schedule изменили только свой слот/пост; правка pubB в Telegram сохранила соседнюю публикацию; publish-now pubB опубликовал новые посты; план удалён. Старые записи pubB после publish-now остались (PUBLISHED/AUTO_DELETED, из Telegram сняты — поведение вне этого рефакторинга), удалены вручную: cmxz6kns500my0cosg27b0tpl, cmxz6ksye00o30cosaf697bsl. Постов и планов с маркером не осталось. UI не менялся.

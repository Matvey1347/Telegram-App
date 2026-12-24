---
id: 9346
title: Managed posts контракт: post planner (STRUCT-24)
project: nexeloq
stage: 2
status: done
order: 12170
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-24
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-24. Файлы: packages/shared/src/types/telegram-managed-posts.ts:239,312.

Шаг: `telegram-post-planner.ts` (planner format/preview/apply), `telegram-managed-posts.ts` — совместимый реэкспорт; второй контракт не создавать.

Тесты до/после: Typecheck API/web, сериализованные planner payload/results, старые imports + PUBLICATION_RELIABILITY.md при касании runtime.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 20:43 UTC, версия b8966faf27f6075e03e8f33a3260579d74423247, typecheck shared/api/web, architecture:check, тесты planner/managed-post зелёные; на проде в Test («Test 2») созданы формат, слот, группа и 2 черновика ZZ-9346-2026-12-22, preview и apply вернули прежний набор полей, 1 пост SCHEDULED на 2027-01-11 03:33 UTC с plannerRunId; расписание снято, всё удалено, остатков нет. UI не открывался (изменены только типы).

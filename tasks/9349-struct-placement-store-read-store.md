---
id: 9349
title: Cross-promotion placement store: ReadStore (STRUCT-30)
project: nexeloq
stage: 2
status: done
order: 12200
depends: [9348]
links: docs/audits/2026-12-20-structure.md STRUCT-30
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-30. Файлы: …cross-promotion-plan-placement.store.ts:303,334,494,539.

Шаг: `CrossPromotionPlacementReadStore` только после mapper и проверки запросов.

Тесты до/после: То же.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 UTC, версия ec2438c87897052ac5605fea86ed882b329846ff (содержит мерж 3dc81fcc5). Перенос методов сверен по диффу; 98 затронутых jest-наборов (994 теста) и `pnpm architecture:check` прошли, 7 postgres-наборов локально пропущены без БД. Файл-источник 426 строк, новый 281. Прод, workspace Test (Test Agent): ВП ZZ-9349-1222 `cps1dd861be108ea661190be5` запланирована в «Test 2» на 26.12; resume дал ожидаемый отказ 400, перенос времени, правка текста в Telegram и reschedule-job прошли, PATCH плана с будущим временем отклонён 400. ВП и посты `cmxz6tewg00160cnr04fkpe7x`, `cmxz6ugqc001u0cnrqomioz3e` удалены, маркированных записей нет; ничего не публиковалось. UI и ru/en не проверялись: фронтенд не менялся.

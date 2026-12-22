---
id: 9333
title: Managed post publication: ManagedPostScheduleService (STRUCT-09)
project: nexeloq
stage: 2
status: done
order: 12040
depends: [9332]
links: docs/audits/2026-12-20-structure.md STRUCT-09
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-09. Файлы: …telegram-managed-post-publication.service.ts:175,263.

Шаг: Механический перенос scheduling (≤300 строк); фасад и атомарность сохраняются.

Тесты до/после: PUBLICATION_RELIABILITY.md до и после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Результат
Планирование (`scheduleManagedPost`, `scheduleManagedPostNatively`) вынесено в `ManagedPostScheduleService`; фасад, DI и экспорты прежние, claims не менялись. Шов тестов: публичные методы фасада (characterization spec). `inspectPastNativeSchedule` — сверка, не планирование, осталась на месте.

проверено: 2026-12-22 18:59 UTC, версия e5e92345909e7a5c78e9cd305adb5dfd9c30f841 (содержит 7d561e69c), workspace Test под Test Agent, preflight ok (2 канала). Прошедшая дата — 400 `TELEGRAM_POST_SCHEDULE_IN_PAST`; botOnly без слота — 400 `TELEGRAM_POST_NOT_SCHEDULED`, черновик не изменён. Native `schedule` (Test Hi Bot) и `schedule-stream` (Test 2): SCHEDULED/TELEGRAM_NATIVE, scheduled message ID получен, return-to-draft снял расписание. С кнопками (Test 2): SCHEDULED/LOCAL, return-to-draft — DRAFT. В Test Hi Bot пост с кнопками отклонён: системный бот там не админ. Маркер ZZ-9333-20261222, ID cmxz2gfkw00dh0ckdlhngb5i8, cmxz2gj5y00dm0ckd22mas7lu, cmxz2gslh00e10ckdu90jntqa, cmxz2h1j900ef0ckd67qfntit, cmxz2hu7n00060cl88me4swvf — удалены (GET 404, в списках маркера нет). Локально: jest по managed-post publication/schedule и активации ВП (без postgres integration) и `pnpm architecture:check` проходят. Не проверялось на проде: фактическая отправка в срок (одиночный отправленный пост нельзя сразу удалить из Telegram через приложение) и активация ВП через `scheduleManagedPostNatively` (только тесты).

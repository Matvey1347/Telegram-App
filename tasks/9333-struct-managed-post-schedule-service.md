---
id: 9333
title: Managed post publication: ManagedPostScheduleService (STRUCT-09)
project: nexeloq
stage: 2
status: accepting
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

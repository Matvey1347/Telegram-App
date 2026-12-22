---
id: 9334
title: Channel access: baseline тесты (STRUCT-10)
project: nexeloq
stage: 2
status: accepting
order: 12050
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-10
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-10. Файлы: apps/api/src/domains/telegram/telegram-channels/telegram-channel-access.service.ts:59,190,289,500.

Шаг: Только тесты: bot доступен/недоступен, workspace isolation, отсутствие блокировки принятой публикации.

Тесты до/после: PUBLICATION_RELIABILITY.md.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

ПРОВЕРКА: #1604 добавляет только spec-файл, производственный код не менялся. Достаточно дымовой проверки: деплой жив, публикационная линия работает. Уменьшение файла-источника делают #9335 и #9336.

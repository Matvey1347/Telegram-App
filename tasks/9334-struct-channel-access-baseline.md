---
id: 9334
title: Channel access: baseline тесты (STRUCT-10)
project: nexeloq
stage: 2
status: done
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

проверено: 2026-12-22 19:31 UTC, версия ad3dc0e63785aa21c38e942d6549ea309de3b3c8 (API; web и Groshly web 5ed849c05), оба SHA содержат 5b15bd007 (#1604, только spec). `production:acceptance-preflight` ok (2 тестовых канала Test), health отвечает ok. Прод API под Test Agent, канал «Test 2», маркер ZZ-9334-20261222: рекламная сделка с ценой 0 (cmxz3ib5k000i0cqxkz6cloz1, пост cmxz3ihka000k0cqxipiosgj6), `TELEGRAM_NATIVE` на 19:30:00, пост и размещение PUBLISHED в 19:30:01 (message 373). Сделка удалена через приложение: DELETE 200, сделка и пост отдают 404; снятие сообщения 373 подтверждено только этим ответом, в самом Telegram не смотрел. Первая заготовка без шага `schedule` (cmxz3atv8004e0cpfc72ti1ti) не публиковалась и удалена так же.

---
id: 9339
title: Source access: выбор публикационного источника (STRUCT-15)
project: nexeloq
stage: 2
status: done
order: 12100
depends: [9298]
links: docs/audits/2026-12-20-structure.md STRUCT-15
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-15. Файлы: apps/api/src/telegram/shared/imports/telegram-source-access.service.ts:520.

Шаг: Выделение выбора источника публикации (отдельный шаг после helper и analytics).

Тесты до/после: Матрица источников + PUBLICATION_RELIABILITY.md до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 20:11 UTC, версия 298f1d2e1531ef1ef6d7fb530b9dee2051f91211, прод, workspace Test: preflight 2 канала ok; publishing-capabilities на «Test Hi Bot» и «Test 2» выбирает MTProto @tgManage770 (кнопки доступны только на «Test 2», где подключён system bot); немедленные посты опубликованы: без кнопок через MTProto (сообщение 7), с кнопкой через system bot (сообщение 374), оба VERIFIED. Оба сообщения удалены из Telegram удалением тестовой сделки с ценой 0, повторная проверка MISSING; записей с ZZ-9339-20261222 (посты, сделки, рекламодатели, черновики) не осталось. UI не проверялся: рефакторинг только в API, сессии в браузере не было.

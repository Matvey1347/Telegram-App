---
id: 9331
title: Managed post publication: baseline тесты (STRUCT-09)
project: nexeloq
stage: 2
status: done
order: 12020
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-09
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-09. Файлы: apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-publication.service.ts:63,175,263,416,615.

Шаг: Только тесты (без переноса): характеристика immediate publish, scheduling, отмены, возврата в draft; фиксация per-post claim, неизвестного исхода, retry, дедлайнов.

Тесты до/после: Весь PUBLICATION_RELIABILITY.md.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.


## Проверка (2026-12-22)

Только тесты, исходник не менялся:
`telegram-managed-post-publication.characterization.spec.ts`. Локально: gate
PUBLICATION_RELIABILITY (162 suites, 1546 тестов; 8 suites с реальной БД пропущены),
typecheck, eslint, `architecture:check`. Для done: деплой содержит PR, приложение открывается.

проверено: 2026-12-22, версия e5e92345909e7a5c78e9cd305adb5dfd9c30f841 (API; web 3dc81fcc5bb5be6314a3a26d17cf925741a6c67a), оба деплоя содержат 651f0368e (#1602, только spec и docs, исходник не менялся). production:acceptance-preflight с 2 тестовыми каналами: ok. Вход под Test Agent: открылись /dashboard, /telegram-channels (видны Test Hi Bot и Test 2), /telegram-posts, /publication-calendar; ответов 5xx и ошибок страницы нет. Только чтение, тестовые данные не создавались.

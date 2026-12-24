---
id: 9293
title: Каталог каналов: ListService (DI) (STRUCT-20)
project: nexeloq
stage: 2
status: done
order: 10240
depends: [9292]
links: docs/audits/2026-12-20-structure.md STRUCT-20
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-20. Файлы: apps/api/src/domains/telegram/telegram-channels/telegram-channel-catalog.service.ts:606.

Шаг: При необходимости `TelegramChannelCatalogListService` с делегирующим фасадом; DI отдельным PR после mapper.

Тесты до/после: Nest compilation, ответы list до/после, число запросов.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 22:57 UTC, версия 9d0f078425073538b86ef52fe9da55104dd9963d, preflight ok (2 канала); Test Agent в workspace Test, только чтение: list (все, owned, archived, pageSize=1 стр. 1–2: counts/pagination верны), owned=false → 400, без токена → 401, select (все, owned, canPostMessagesOnly) отдают «Test Hi Bot» и «Test 2»; 4 suite каталога и модуля и architecture:check зелёные, источник 245 строк, новый сервис 291. Сравнение со старой версией прода и число запросов на проде не измерялись (покрыты тестами). Тестовые данные не создавались.

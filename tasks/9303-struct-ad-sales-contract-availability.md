---
id: 9303
title: Ad-sales контракт: availability/slots (STRUCT-05)
project: nexeloq
stage: 2
status: done
order: 10340
depends: [9302]
links: docs/audits/2026-12-20-structure.md STRUCT-05
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-05. Файлы: packages/shared/src/types/telegram-ad-sales.ts:263.

Шаг: `telegram-ad-sales-availability.ts` — slots; только перенос типов. Если шаг требует правок runtime/scheduling-полей — остановиться и перенести карточку за gate.

Тесты до/после: Typecheck API/web, fixtures до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Деньги/Finance: перед переносом зафиксировать тестами публичные ответы/сериализацию денежных полей, после переноса те же тесты без правок ожиданий.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.


проверено: 2026-12-22 (UTC), версия API ad3dc0e63785aa21c38e942d6549ea309de3b3c8, web 5ed849c05b73e946ae4d48f3934e11f5266414e0 (обе содержат merge ef353923a, PR #1706). Preflight ok (2 тестовых канала). Под Test Agent в workspace Test: POST /telegram-ad-sales/availability на 7 дней — 201, ключи from/slots/summaries/to/warnings, 14 слотов AVAILABLE по 2 каналам, денежные поля строками; занятых слотов на проде нет, сериализацию existingPlacement покрывает reader-spec. CI PR #1706 7/7 (typecheck API/web, architecture:check). Только чтение, тестовые данные не создавались; UI не менялся, в браузере не проверялся.

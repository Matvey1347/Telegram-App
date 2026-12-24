---
id: 9286
title: Query keys: telegram-группа (STRUCT-01)
project: nexeloq
stage: 2
status: done
order: 10170
depends: [9285]
links: docs/audits/2026-12-20-structure.md STRUCT-01
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-01. Файлы: apps/web/src/lib/query-keys.ts:93.

Шаг: `query-keys/telegram.ts`: перенести telegram-ключи, реэкспорт из `query-keys.ts`. Публикационные ключи семантически не менять.

Тесты до/после: Тесты ключей и инвалидирования до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Результат

Влито в main: PR #1566 (a1c881c45), CI зелёный. Повторная локальная проверка 22.12.2026: все 10
перенесённых фабрик побайтно совпадают с версией до переноса; `vitest related` для
`query-keys/telegram.ts` (373 файла), typecheck web и `pnpm architecture:check` проходят;
`query-keys.ts` 179 строк, `query-keys/telegram.ts` 262 строки. UI и данные не менялись.
Осталась дымовая проверка прода проверяющим.

проверено: 2026-12-22 UTC, версия 7e964053c7878f4373703d736227f8388eccc4eb (API и Groshly; web bdc132738dda452cbe3bf234105eeddecaddbf92, оба содержат a1c881c45), дымовая проверка прода под Test Agent в workspace Test: preflight ok (2 канала); список каналов, боты, AI-постинг, календарь публикаций и сети открываются без ошибок API и страницы; тестовая сеть ZZ-9286-20261222 (cmxyqeva500150cqhje0j982d) создана, переименована и удалена, список и карточка обновлялись без перезагрузки, после удаления сети нет.

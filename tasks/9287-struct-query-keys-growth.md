---
id: 9287
title: Query keys: growth-группа (STRUCT-01)
project: nexeloq
stage: 2
status: done
order: 10180
depends: [9286]
links: docs/audits/2026-12-20-structure.md STRUCT-01
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-01. Файлы: apps/web/src/lib/query-keys.ts:336,417.

Шаг: `query-keys/growth.ts`: перенести growth-ключи, реэкспорт; затем (отдельно, только если ≤300 строк влезает) миграция импортов на подмодули.

Тесты до/после: Тесты ключей и инвалидирования до/после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Результат

`adHypothesisKeys`, `adCampaignKeys`, `mutualPromotionFolderKeys`, `botBillingKeys`, `botAdsKeys`
перенесены в `apps/web/src/lib/query-keys/growth.ts`, фасад `query-keys.ts` их реэкспортирует
(179 → 111 строк). Миграция импортов не делалась: вместе с переносом не влезает в 300 строк.
`vitest related` (374 набора, 2055 тестов), typecheck web, eslint и `pnpm architecture:check`
проходят. UI и данные не менялись. Осталась дымовая проверка прода проверяющим.

проверено: 2026-12-22 (UTC), версия c4940973d5e4e53fd632f152f7714da70e88a809, прод Nexeloq, workspace Test, Test Agent: кампания `ZZ-9287-2026-12-22` (cmxyteeih000v0cqzgo1yn8dw) и гипотеза `ZZ-9287-2026-12-22-H` (cmxytf9qh001n0cqz0u81fb90) появились в списках без перезагрузки и после удаления через приложение исчезли без перезагрузки; вкладки кампаний, гипотез и взаимопиара открываются. Ключи bot billing / bot ads на проде не проверялись: в Test нет бота.

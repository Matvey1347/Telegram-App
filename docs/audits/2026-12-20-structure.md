# Аудит структуры — частичный срез 2026-12-20

База: `6fda6ced02c9a3b3c52024c27fa415f65f28032f` (`origin/main`). **Аудит не завершён**: рейтинг — очередь для проверки, а не 30 подтверждённых дефектов. Прод и секреты не использовались. R264–R267 из `docs/agents/REFACTOR_PROGRAM.md` не повторялись.

## Метод и ограничения

Подсчитаны отслеживаемые TS/TSX в apps/api, apps/web, apps/standalone, products и packages/shared, исключая `.d.ts` и имена с маркерами spec/test. Строки — `splitlines`; импорты и экспортные объявления — приблизительный подсчёт регулярными выражениями, а не число отдельных имён. 2781 файл, **271 >400, 0 >800**. `pnpm architecture:check` на базе прошёл (2795 production TS/TSX: другая область/правила подсчёта). Рейтинг: строки × число изменений файла в `git log --since=90.days` × число различных зависимых файлов по рёбрам imports/imports_from графа. Нулевые множители дают нулевой балл; баррели и популярные контракты завышены. Граф был создан до переключения на базу и может не соответствовать ей; числа зависимых только ориентировочные, требуется пересборка и повторение на базе. Импорты и экспорты не являются семантическим анализом.

## Проверенные кандидаты

**STRUCT-01 · medium · maintainability** — `apps/web/src/lib/query-keys.ts:3`, `:93`, `:336`, `:417`: один файл содержит фабрики ключей нескольких независимых областей. При изменениях несвязанные команды правят один общий файл. План: перенести по одной группе в `query-keys/telegram.ts`, `query-keys/growth.ts`, `query-keys/workspace.ts`, оставляя прежние re-export и идентичные массивы; один домен на PR ≤300 строк. До и после проверить значения ключей и существующие тесты инвалидирования; финансовые/публикационные ключи переносить отдельно. Риск: неверный ключ или invalidation; публикационную логику не менять. Зависимости: независимые группы после сохранения публичного барреля.

**STRUCT-02 · medium · maintainability** — `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plans.service.ts:72`, `:111`, `:204`, `:428`, `:667`: сервис совмещает обновление ссылок, создание, список, историческое объединение и удаление. При сопровождении исторического объединения приходится читать общий сервис с операциями планирования. План: сначала покрыть публичное объединение планов успешным и ошибочным сценарием с проверкой workspace; затем выделить `CrossPromotionPlanHistoryService` для `mergeHistorical`, сохранив делегирующий публичный метод и транзакционные границы. Если перенос превышает 300 строк, сначала выделить чистые преобразования отдельным PR, затем orchestration. Все изменения, затрагивающие scheduling, claims или публикацию, **требуют PUBLICATION_RELIABILITY gate**; не менять порядок атомарных операций. Дальнейшее отделение удаления зависит от первого шага и отдельной проверки вызовов.

## Рейтинг для адресной проверки — не подтверждённые находки

`L` — строки, `C` — коммиты, `D` — зависимые по имеющемуся графу, `E` — экспортные объявления, `I` — импорты. Порядок по L×C×D. Строка L1 означает файл, а не место доказанного дефекта.

| # | Файл | L | C | D | E | I | Балл |
|---|---|---:|---:|---:|---:|---:|---:|
| 1 | `apps/web/src/lib/query-keys.ts:1` | 454 | 49 | 185 | 27 | 1 | 4115510 |
| 2 | `packages/shared/src/index.ts:1` | 106 | 30 | 1145 | 8 | 0 | 3641100 |
| 3 | `apps/web/src/lib/api.ts:1` | 371 | 18 | 434 | 32 | 18 | 2898252 |
| 4 | `apps/api/src/telegram/shared/mtproto/telegram-mtproto.client.ts:1` | 728 | 28 | 66 | 4 | 22 | 1345344 |
| 5 | `packages/shared/src/types/telegram-ad-sales.ts:1` | 635 | 18 | 71 | 40 | 7 | 811530 |
| 6 | `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales.service.ts:1` | 773 | 27 | 36 | 2 | 41 | 751356 |
| 7 | `packages/shared/src/types/telegram-crm.ts:1` | 469 | 17 | 79 | 54 | 7 | 629867 |
| 8 | `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:1` | 520 | 12 | 72 | 3 | 3 | 449280 |
| 9 | `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-publication.service.ts:1` | 780 | 17 | 32 | 1 | 24 | 424320 |
| 10 | `apps/api/src/domains/telegram/telegram-channels/telegram-channel-access.service.ts:1` | 648 | 12 | 48 | 1 | 19 | 373248 |
| 11 | `apps/web/src/components/ui/modal.tsx:1` | 224 | 10 | 130 | 1 | 9 | 291200 |
| 12 | `apps/web/src/lib/api-types/growth/ad-campaigns.ts:1` | 332 | 17 | 48 | 26 | 7 | 270912 |
| 13 | `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plans.service.ts:1` | 748 | 32 | 11 | 1 | 18 | 263296 |
| 14 | `apps/api/src/domains/telegram/telegram-channels/dto.ts:1` | 571 | 13 | 35 | 41 | 5 | 259805 |
| 15 | `apps/api/src/telegram/shared/imports/telegram-source-access.service.ts:1` | 709 | 10 | 36 | 2 | 6 | 255240 |
| 16 | `apps/web/src/lib/api-types/telegram/telegram-channels.ts:1` | 287 | 9 | 95 | 15 | 3 | 245385 |
| 17 | `apps/web/src/lib/features/growth/telegram-crm-api.ts:1` | 427 | 13 | 44 | 10 | 3 | 244244 |
| 18 | `apps/web/src/components/layout/app-shell.tsx:1` | 389 | 19 | 26 | 1 | 30 | 192166 |
| 19 | `apps/web/src/i18n/locales/en/common.ts:1` | 646 | 32 | 9 | 0 | 1 | 186048 |
| 20 | `apps/api/src/domains/telegram/telegram-channels/telegram-channel-catalog.service.ts:1` | 632 | 10 | 27 | 1 | 18 | 170640 |
| 21 | `apps/web/src/lib/features/growth/telegram-crm-query.ts:1` | 377 | 7 | 64 | 11 | 4 | 168896 |
| 22 | `apps/web/src/components/icons/icon-picker.tsx:1` | 727 | 7 | 31 | 1 | 16 | 157759 |
| 23 | `apps/api/src/domains/telegram/telegram-channels/telegram-channels.module.ts:1` | 372 | 32 | 13 | 1 | 156 | 154752 |
| 24 | `packages/shared/src/types/telegram-managed-posts.ts:1` | 338 | 10 | 45 | 32 | 2 | 152100 |
| 25 | `packages/shared/src/types/dashboard-insights.ts:1` | 207 | 19 | 37 | 15 | 3 | 145521 |
| 26 | `apps/web/src/providers/toast-provider.tsx:1` | 570 | 3 | 85 | 5 | 6 | 145350 |
| 27 | `packages/shared/src/types/cross-promotion-plans.ts:1` | 202 | 13 | 53 | 15 | 3 | 139178 |
| 28 | `apps/api/src/domains/telegram/telegram-crm/telegram-crm-runtime-manager.service.ts:1` | 726 | 8 | 23 | 1 | 21 | 133584 |
| 29 | `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-transaction.dto.ts:1` | 546 | 10 | 22 | 32 | 6 | 120120 |
| 30 | `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-identity.service.ts:1` | 412 | 18 | 16 | 4 | 15 | 118656 |

## Непроверенные гипотезы и остаток

- Для остальных кандидатов рейтинга прочитать обязанности, места вызова и тесты; дать по каждому подтверждённому план разрезания, оценку ≤300 строк, зависимости и сохранение поведения. Не считать размер сам по себе дефектом.
- Пересобрать граф на указанной базе, повторить подсчёт зависимых и сохранить воспроизводимый скрипт и полный пофайловый набор метрик. Проверить статические и динамические зависимости, type-only импорты и Nest DI.
- Проверить сервисы и контроллеры на повторение логики и границы доменов; архитектурная проверка не доказывает отсутствие семантических нарушений. Проверить большие компоненты, query hooks, типы и сравнить повторы с `apps/web/src/components/ui` и `docs/design-system`.
- Недостающие общие компоненты: **пока не установлены**. Имеются `Modal`, `CustomSelect`, `MultiSelect`, `Pagination`, `QueryContentState` и другие примитивы; перенос между внутренним UI и продуктом Finance запрещён без соблюдения продуктовой границы. Конкретные пары использования ещё не проверены.
- Топ-10 исправлений по пользе/риску составить после завершения проверки: предварительно STRUCT-01, затем STRUCT-02 с gate при касании публикации. Остальные восемь не установлены.

## Проверенные классы без подтверждённых находок

`architecture:check` не сообщил нарушений проверяемых статических политик продуктовых границ; это не доказывает отсутствие иных нарушений. Другие классы полностью не проверены.

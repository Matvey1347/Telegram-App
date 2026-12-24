---
id: 9330
title: Общий компонент PlacementDateField (UI-10)
project: nexeloq
stage: 2
status: done
order: 12010
depends: []
links: docs/audits/2026-12-20-structure.md
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, общий UI-компонент (аудит структуры, раздел «Потенциально общие UI-компоненты»). Файлы: apps/web/src/components/features/growth/ad-sales/ad-sale-placement-card.tsx:214 и growth/ad-campaigns/mutual-promotion/mutual-promotion-imported-post-card.tsx:88.

Шаг: Сначала сравнить два места (клавиатура, accessibility, ошибки, состояния, область владения); если существующий примитив подходит — расширить его, а не создавать новый. Проверить timezone и publish semantics; использовать `DateInput`, scheduling policy не смешивать. Одна карточка = компонент + применение в этих ≤3 местах; остальные места — следующими карточками. Если семантика не совпала — зафиксировать это в карточке и закрыть без кода.

Тесты до/после: Тесты timezone и граничных дат до/после. Тест интеракции с двумя реальными потребителями; мобильная вёрстка ~390px.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Итог 2026-12-22: закрыто без кода (семантика не совпала)

Общее у двух мест — только `FormField` + `DateInput`/`TimeInput`. Существующие примитивы подходят как есть, расширять нечего: `PlacementDateField` был бы пустой обёрткой.

| | ad-sale-placement-card | mutual-promotion-imported-post-card |
|---|---|---|
| Подпись и обязательность | Date, без звёздочки; сохранение требует корректную дату и время | Publication date, со звёздочкой; `required` у `FormField` только визуальный, не атрибут поля |
| Изменение даты | сбрасывает `inventoryOpportunityKey` и `telegramPostId` | меняет только `date` |
| Часовой пояс | канала (`placement.timezone`) | workspace (перевод в UTC в `mutual-promotion-post-import.tsx`) |
| Проверка границ | `isValidZonedDateTimeInput`, прошлые слоты | период активности папки, в родителе |
| Раскладка | 4 поля в ряд (дата, время, формат, цена) | дата + время 140px |

Клавиатура, popover и состояния уже общие внутри `DateInput`. Код и публикационная линия не менялись, поэтому PUBLICATION_RELIABILITY-регрессии и мобильная проверка не нужны.

Замечено по коду, вне этой карточки (не воспроизводилось): в mutual-promotion очищенная дата оставляет кнопку «Add post(s)» активной, а `zonedDateTimeToUtc(...).toISOString()` бросает `RangeError` вне `try` — пользователь не видит ошибки.

проверено: 2026-12-22 (UTC), версия e5e92345909e7a5c78e9cd305adb5dfd9c30f841 (API; web 3dc81fcc, код `apps/web` и `packages` между ними не различается). Кода по задаче нет: в `apps` и `packages` нет `PlacementDateField`, таблица различий сверена с кодом обоих мест. `production:acceptance-preflight` (2 тестовых канала) прошёл. UI на проде и мобильная вёрстка не открывались: поведение не менялось. Тестовые данные не создавались.

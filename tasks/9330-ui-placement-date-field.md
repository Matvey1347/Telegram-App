---
id: 9330
title: Общий компонент PlacementDateField (UI-10)
project: nexeloq
stage: 2
status: queued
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

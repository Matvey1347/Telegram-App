---
id: 9325
title: Общий компонент DraftModalScaffold (UI-5)
project: nexeloq
stage: 2
status: done
order: 10510
depends: []
links: docs/audits/2026-12-20-structure.md
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, общий UI-компонент (аудит структуры, раздел «Потенциально общие UI-компоненты»). Файлы: apps/web/src/components/features/growth/ad-campaigns/hypothesis-form-modal.tsx:235 и growth/ad-campaigns/promo-form-view.tsx:74.

Шаг: Сначала сравнить два места (клавиатура, accessibility, ошибки, состояния, область владения); если существующий примитив подходит — расширить его, а не создавать новый. Modal + picker на существующих `Modal`, `ModalDraftPicker`, `useWorkspaceModalDrafts` (docs/design-system/MODAL_DRAFTS.md). Одна карточка = компонент + применение в этих ≤3 местах; остальные места — следующими карточками. Если семантика не совпала — зафиксировать это в карточке и закрыть без кода.

Тесты до/после: Тесты черновиков и закрытия до/после. Тест интеракции с двумя реальными потребителями; мобильная вёрстка ~390px.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Результат

Семантика двух мест совпала: `components/ui/draft-modal-scaffold.tsx` (Modal + picker) применён в обоих.
Сессия черновиков (`useWorkspaceModalDrafts`) остаётся у фичи; DOM и тексты не менялись.

Дымовая проверка прода 2026-12-23: health api, www и groshly — 723adac90, содержит мерж #1571 (01c9e0773); приложение открывается (200). Данные на проде не создавались.

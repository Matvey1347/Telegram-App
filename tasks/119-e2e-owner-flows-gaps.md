---
id: 119
title: Повтор задачи 59: сквозные сценарии кампейн-ссылки, правки рекламы и долга
project: nexeloq
stage: 1
status: queued
order: 78
depends: [59]
links: повтор задачи 59
origin: agent
estimate: 3
---
Повтор задачи 59. При проверке 2026-12-13 (main 406e0289) в `scripts/qa/e2e/scenarios/` есть пять сценариев: `vp-create-edit`, `ad-multi-channel`, `deal-transaction`, `groshly-partial-refund`, `groshly-recurring-payment`. Не хватает по сценарию задачи 59: (1) регистрации ссылки кампании; (2) правки самой рекламы (текст, цена, каналы), а не только переноса одного размещения; (3) отдельного сценария долга Groshly (сейчас долг виден только как часть возврата). Также в `docs/qa/E2E_OWNER_FLOWS.md` сказано, что job `e2e-owner-flows` блокирует мерж только когда он отмечен required в branch protection: проверить и включить. Приёмка: три сценария добавлены, проходят в CI PR; job required.

---
id: 9451
title: Финансовые суммы с type=number: общее поле суммы (перевод, участники, расходы взаимопиара)
project: nexeloq
stage: 1
origin: owner
status: done
order: 9451
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 3
---

# Финансовые суммы с type=number: общее поле суммы (перевод, участники, расходы взаимопиара)

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила native-number-input (деньги).

## Что сделать

Файлы (3–5, до 300 строк):

- `apps/web/src/components/features/finance/internal/finance-overview-modals.tsx`
- `apps/web/src/components/features/workspace/workspace-member-finance.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-bulk-expense-controls.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-folder-detail-modal.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-participants-editor.tsx`

Заменить на общие компоненты: CurrencyAmountInput. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

проверено: 2026-12-22, версия a1c881c458a03a7d7b4f47119128fc5208cc2d6d, прод Nexeloq, workspace Test, Test Agent, 390 px: все пять полей сумм показывают CurrencyAmountInput с кодом валюты, без горизонтального переполнения. Начальная инвестиция 12.5 AED и расход участника 4.5 → 5.75 USD сохранились (маркер ZZ-9451-20261222); расход на всех участников проверен вводом без сохранения; выплата и инвестирование зарплаты отправляют 7.25 (комиссия подставлена в ответе API, запросы перехвачены, в базу не писались). Снимков «до» нет. Очистка: папка cmxyj6olc006z0cmsfe0ca25i удалена; транзакции cmxyivngf00570cmswca8bzfg и cmxyj6p2a00720cmsbsq0eg9a удалены (лежат в корзине); счета cmxyivmyc00560cms9bsdsnfi и cmxyj61h6006v0cmsd9ash4hv заархивированы (приложение счета не удаляет).

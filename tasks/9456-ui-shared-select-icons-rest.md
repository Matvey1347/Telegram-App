---
id: 9456
title: Select с иконками: детали сделки, AI-агент контента, шаблоны каналов, обслуживание ссылок, поля шаблонов
project: nexeloq
stage: 1
origin: owner
status: done
order: 9456
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 3
---

# Select с иконками: детали сделки, AI-агент контента, шаблоны каналов, обслуживание ссылок, поля шаблонов

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила select-without-icons, native-number-input, money-input-without-currency.

## Что сделать

Файлы (3–5, до 300 строк):

- `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-detail-editors.tsx`
- `apps/web/src/components/features/operations/ai/content-agent-panel.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-channel-message-template-order.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-invite-link-maintenance-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-channel-message-template-price-options.tsx`

Заменить на общие компоненты: Select с data-icon-*, CurrencyAmountInput. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

проверено: 2026-12-22 (UTC), версия e0af4f3e4dabba3339debc5618db741ebf754f68, дымовая проверка прода на 390 px в workspace Test (Test Agent): значки в Select канала AI-агента, аккаунта обслуживания ссылок, «Group by» и выбора поста в деталях сделки; суммы пакета в шаблоне с подписью USD, поле скидки принимает значение; формы не сохранялись. Временная сделка cmxyvmfue01ff0cqzi417xpdm (без оплаты и поста, 27.01.2027) удалена; клиент cmxysdq3a00530cmsjfisfiv2 (zz9456_20261222, уже был в архиве) остаётся в архиве: удаления клиентов в приложении нет.

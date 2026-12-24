---
id: 9454
title: Дашборд, AI и каналы: суммы с видимой валютой (безубыточность, цена заявки, экономика канала, шаблоны)
project: nexeloq
stage: 1
origin: owner
status: done
order: 9454
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 3
---

# Дашборд, AI и каналы: суммы с видимой валютой (безубыточность, цена заявки, экономика канала, шаблоны)

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила money-input-without-currency.

## Что сделать

Файлы (3–5, до 300 строк):

- `apps/web/src/components/features/operations/dashboard/dashboard-channel-break-even.tsx`
- `apps/web/src/components/features/operations/dashboard/dashboard-request-price-input.tsx`
- `apps/web/src/components/features/operations/ai/ai-operations.tsx`
- `apps/web/src/components/features/telegram/telegram/channel-economics-editor.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-channel-message-template-editor.tsx`

Заменить на общие компоненты: CurrencyAmountInput. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

проверено: 2026-12-22 UTC, версия 8ba2a380fc2c3b5ddf2726855b58f73bb6a428b7, прод, workspace Test (Test Agent), ширина 390 px: цена заявки на дашборде (USD; PUT перехвачен в браузере: 4.54 USD, не записано); сверка AI (USD; POST перехвачен: 0.0123, не записано); экономика канала Test 2 (USD в 4 полях, значения сохранены, перечитаны и очищены); шаблон ZZ-9454-2026-12-22 (итог 9454, валюта следует за «Display currency», сохранён, открыт повторно, удалён). `dashboard-channel-break-even.tsx` на проде не отображается: компонент нигде не подключён (только тест). Замечено вне задачи: Internal CPM 9.45 перечитывается как 9.449999999999999.

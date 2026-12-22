---
id: 9452
title: Поля type=number в AI, анализе каналов, пригласительных ссылках и задачах: сумма или целое
project: nexeloq
stage: 1
origin: owner
status: accepting
order: 9452
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 3
---

# Поля type=number в AI, анализе каналов, пригласительных ссылках и задачах: сумма или целое

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила native-number-input (деньги/лимиты).

## Что сделать

Файлы (3–5, до 300 строк):

- `apps/web/src/components/features/operations/ai/ai-configuration.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-channels-analysis-modal.tsx`
- `apps/web/src/components/features/telegram/telegram/telegram-invite-link-create-inline.tsx`
- `apps/web/src/components/features/operations/scheduled-tasks/scheduled-task-modals.tsx`

Заменить на общие компоненты: CurrencyAmountInput для денег, общее целочисленное поле для лимитов. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

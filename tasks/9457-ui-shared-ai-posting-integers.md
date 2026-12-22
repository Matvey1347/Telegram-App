---
id: 9457
title: Целочисленные поля AI Posting и аналитики каналов: одно общее поле вместо type=number
project: nexeloq
stage: 1
origin: owner
status: accepting
order: 9457
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 3
---

# Целочисленные поля AI Posting и аналитики каналов: одно общее поле вместо type=number

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила native-number-input (счётчики).

## Что сделать

Файлы (3–5, до 300 строк):

- `apps/web/src/components/features/telegram/ai-posting/ai-posting-generation-controls.tsx`
- `apps/web/src/components/features/telegram/ai-posting/ai-posting-images-section.tsx`
- `apps/web/src/components/features/telegram/ai-posting/ai-posting-length-editor.tsx`
- `apps/web/src/components/features/telegram/ai-posting/ai-posting-mode-fields.tsx`
- `apps/web/src/components/features/telegram/ai-posting/ai-posting-sphere-weights.tsx`

Заменить на общие компоненты: общее целочисленное поле (маска, min/max, шаг), без стрелок браузера. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

## Итог (PR #1540)

Пять файлов AI Posting переведены на общие `IntegerInput` и `DecimalInput` (дробные X/Y водяного знака), записи убраны из
allowlist. Локальные снимки до/после на 390 px совпадают (кроме разделителя «92,5» → «92.5»), переполнения нет.
Остаётся: дымовая проверка после деплоя (открыть настройки AI Posting, ввести число постов и X/Y). Поля аналитики каналов
(`channel-analytics-posts-table.tsx`) в список файлов этой задачи не входили.

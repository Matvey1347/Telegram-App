---
id: 9457
title: Целочисленные поля AI Posting и аналитики каналов: одно общее поле вместо type=number
project: nexeloq
stage: 1
origin: owner
status: done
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

проверено: 2026-12-22, версия 0aa92f733aa50437683bea8fa0639c163ac0ee5a (API, web, Groshly; содержит a815f14df). Прод, workspace Test,
Test Agent, канал «Test Hi Bot», ширина 390 px: `input[type=number]` на странице AI Posting нет, горизонтального переполнения нет.
Число постов: цифровая маска, значения вводятся (генерацию не запускал). Длина 5000–6000 (буква отброшена), веса сфер 60/30
(150 не принято), X 92,5→92.5 и Y 7 (150 ограничено до 100) сохранены и видны после перезагрузки. Временные длина и две сферы
`ZZ-9457-20261222` удалены, настройки совпали с исходными. `AiPostingModeFields` (срок годности черновика) нигде не
рендерится, на проде не проверялся. Поле в `channel-analytics-posts-table.tsx` в задачу не входило и остаётся в allowlist.

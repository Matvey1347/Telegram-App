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

## Приёмка 2026-12-22: баг, задача возвращена в in_progress

Прод `a1c881c4` (содержит `8cdd58e34`), workspace Test, 390 px.

**Баг (поле Price в `telegram-channels-analysis-modal.tsx`).** Поле стало текстовым без фильтра и проверки:
`abc` и `1 500` проходят валидацию формы, а `price` молча выпадает из запроса (при редактировании цены 30
ввод `1 500` отправляет запрос без цены); `-5` отправляется (раньше стоял `min="0"`).
Ожидание: неверный ввод отфильтрован или форма не отправляется с понятной ошибкой ru/en; добавить тест модалки.
Проверено временным vitest-тестом самой модалки: на проде она в Test недоступна (нет внешних каналов).

**Остальное сошлось:** AI limits (сохранение и возврат значений, `150` в Budget warning не отправляется),
Scheduled tasks (интервал 120 → 1121 → 1120 → 120, `2000` невалидно), пригласительная ссылка
(фильтр цифр, `usageLimit: 15` ушёл на сервер).

**Не удалено:** ссылка `ZZ-9452-2212`, id `cmxyjoqm200e40cms44paa3al`, тестовый канал Test 2
(`cmxp8lu7f00900cqgmtxyqgxi`): в приложении нет удаления и отзыва ссылок.

## Исправление 2026-12-23 (ветка `r9452-finish-mxziaklx`)

Поле Price модалки анализа: пробелы-разделители и запятая принимаются; всё, что не является числом ≥ 0
(`abc`, `-5`, `1e5`, `1.5.5`), не даёт отправить форму и показывает ошибку ru/en; пустое поле — без цены.
Тест: `telegram-channels-analysis-modal.test.tsx` (до правки 6 из 11 падали). Приёмка: дымовая после деплоя.

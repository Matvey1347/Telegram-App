---
id: 9455
title: Select с иконками для счетов, каналов и участников: CRM-лиды, трекинг рекламы, взаимопиар
project: nexeloq
stage: 1
origin: owner
status: done
order: 9455
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 2
---

# Select с иконками для счетов, каналов и участников: CRM-лиды, трекинг рекламы, взаимопиар

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила select-without-icons.

## Что сделать

Файлы (3–5, до 300 строк):

- `apps/web/src/components/features/growth/ad-sales/ad-campaign-tracking-page.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/leads/lead-channel-picker.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/leads/lead-source-form.tsx`
- `apps/web/src/components/features/growth/ad-sales/crm/leads/lead-source-settings.tsx`
- `apps/web/src/components/features/growth/ad-campaigns/mutual-promotion/mutual-promotion-participants-editor.tsx`

Заменить на общие компоненты: Select с data-icon-* (общий хелпер иконок сущностей из 9450). Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

проверено: 2026-12-22 20:35 UTC, версия b8966faf27f6075e03e8f33a3260579d74423247 (web и API). Прод, workspace Test, Test Agent, 390 px. Видно иконки, выбор значения сохраняется, горизонтального переполнения в трекинге и взаимопиаре нет: форма источника лидов (тип 📣/📥, выбор аккаунта; тело POST прежнее, запрос заблокирован), участники папки взаимопиара (Test Hi Bot и Test 2, 📣 Publisher / 💳 Paid, поля расхода появляются и пропадают, без сохранения), трекинг кампании (выбор размещения по каналу). Размещения трекинга и аккаунты пикера подставлены ответами-заглушками (в Test нет вышедших сделок и живого аккаунта). `LeadSourceSettings` не подключён ни к одному экрану приложения (так было и до задачи), на проде не проверяется. Снимки «до» не снимались. Тестовые данные не создавались.

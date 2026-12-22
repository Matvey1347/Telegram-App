---
id: 9455
title: Select с иконками для счетов, каналов и участников: CRM-лиды, трекинг рекламы, взаимопиар
project: nexeloq
stage: 1
origin: owner
status: accepting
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

---
id: 9453
title: Продажи рекламы: суммы с видимой валютой (ad-sale, цены, детали сделки)
project: nexeloq
stage: 1
origin: owner
status: done
order: 9453
depends: [9442]
links: чат владельца 2026-12-21; срез аудита 9442
estimate: 3
---

# Продажи рекламы: суммы с видимой валютой (ad-sale, цены, детали сделки)

Срез аудита `docs/audits/2026-12-21-ui-shared-components.md`: правила money-input-without-currency.

## Что сделать

Файлы (3–6, до 300 строк):

- `apps/web/src/components/features/growth/ad-sales/ad-sale-modal.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sale-network-pricing.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sale-placement-card.tsx`
- `apps/web/src/components/features/growth/ad-sales/ad-sales-sale-detail-editors.tsx`
- `apps/web/src/components/features/growth/ad-sales/deal-pricing.tsx`
- `apps/web/src/components/features/growth/ad-sales/pay-leads-modal.tsx` (цена за лид; дата и счёт уже в #1260)

Заменить на общие компоненты: CurrencyAmountInput. Убрать записи этих файлов из
`scripts/quality/ui-shared-controls-allowlist.json` (`pnpm audit:ui-shared-controls --write`).

## Регрессионный тест

Тест компонента: общий контрол отрисован (иконки/валюта/дата), значение сохраняется как раньше;
`pnpm architecture:check` зелёный после сокращения списка.

## Приёмка

Локально, ширина 390 px: снимки до/после, поведение формы прежнее.

## Рамки

Один PR, веб; тексты ru/en; публикационную линию не трогать.

проверено: 2026-12-24, версия 927cb6e4b93d2fb5eb32a11478232c911c7f297c (web) и f3c8e36f1ad5de972e8d90fa799d4090038d862e (API), обе содержат 8720f3e71 (#1503). Прод, workspace Test, Test Agent, ширина 390 px: валюта USD видна в полях суммы новой продажи (сумма продажи, цена размещения, полученная сумма, цена за заявку), в карточке сделки (цена за заявку) и редакторе размещения; введённые значения держатся, 10+10 → 13+10 = 23.00; цена за заявку 2,25 сохранилась и открылась как 2.25; горизонтальной прокрутки страницы нет. «Оплатили заявки»: в Test нет активных счетов, поэтому счёт USD подставлен только в браузере проверяющего (на сервер ничего не писалось), суффикс USD виден. Снимок «до» не переснимался (прод уже с правкой). Очистка: сделка cmy1o7hmy000j0codfl10vx1k удалена; клиент zz9453d261224 (cmy1o7hh3000h0cod11uugm47) заархивирован через API приложения (безвозвратного удаления клиентов нет).

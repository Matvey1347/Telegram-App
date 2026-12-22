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

проверено: 2026-12-22 UTC, версия web 7e964053c / API 5dcb08b7 (обе содержат c140da6a2), прод, workspace Test, Test Agent, 390 px (headless Chrome): в AI → Агенты выбор «Test 2» с иконкой уходит в запрос advise; в окне обновления ссылок выбранный MTProto-аккаунт с иконкой уходит в запрос; в шаблоне сообщения «Group by» Custom name/Network с иконками, сумма пакета принимает 123.45 с подписью USD, скидка пакета принимает 15; в деталях сделки выбор поста (📄) уходит в edit-workflow как telegramPostId. Изменяющие запросы этих форм блокировались в браузере, на сервер не уходили. Снимков «до» на проде нет. Тестовая сделка cmxysdq8m00550cmsxy6f824k (20.01.2027, без поста и денег) удалена; клиент cmxysdq3a00530cmsjfisfiv2 (zz9456_20261222) архивирован — удаления клиентов в приложении нет; сделок, кампаний, шаблонов и черновиков с маркером не осталось.

---
id: 367
title: formattedHtml: серверная валидация поля (frontend-01, серверная часть)
project: nexeloq
stage: 1
origin: agent
status: done
order: 367
depends: [366]
links: аудит 2026-12-20: docs/audits/2026-12-20-frontend.md frontend-01
estimate: 3
---

# formattedHtml: серверная валидация поля (frontend-01, серверная часть)

## Находка

- frontend-01 (high, security), серверная часть: `apps/api/src/domains/growth/promos/dto.ts:25,50` (`@IsString()` без лимита), `telegram-bot-ads/bot-ads.dto.ts:81-84`, `telegram-ad-sales-transaction.dto.ts:456`. Сервер хранит произвольную строку; клиентская санитизация закрыта отдельной карточкой.

## Что исправить

- Лимит длины и allowlist тегов и атрибутов на сервере, общий валидатор для трёх DTO (reuse, shared-контракт в `packages/shared`). Меняет сохраняемый текст поста, поэтому проверять тексты, которые уже в очереди публикации (существующие допустимые посты не отклонять задним числом). До 200 строк.

## Регрессионный тест

- Допустимое форматирование Telegram проходит без изменений; опасные теги и атрибуты отклоняются или нормализуются; уже сохранённые посты читаются.

## Публикационное ядро

Требует PUBLICATION_RELIABILITY gate: регрессии из `docs/telegram/PUBLICATION_RELIABILITY.md` (раздел Required regression gates: планировщик, due-предикат, сверка managed-постов, lifecycle ВП, журнал публикации, транспорт Telegram; сбой одного канала не блокирует другие; дедлайн-регрессии). Ожидание, задержка или общая очередь на линии публикации не добавляются, per-post claim остаётся атомарным. Не мержить в окнах ±30 минут от публикаций. Приоритет ниже обычных задач; зависит от предыдущего шага цепочки (поле depends).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально: создать промо и рекламный пост с допустимым и опасным `formattedHtml`; допустимое сохраняется, опасное отклонено. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

## Проверка прода 2026-12-23: возврат в работу

проверено: 2026-12-23, версия 15b8cb148eb25c35b3bdfeb02ee415b731b062d8 (содержит ae1cd4b41; api, www, groshly). Workspace Test, Test Agent, маркер ZZ-367-20261223: промо с допустимым formattedHtml сохранено байт в байт; img, script, javascript: (в т.ч. через entity), onclick, style и строка 48 001 символ отклонены (400) на create и update, сохранённый текст не изменился; DTO bot-ad и ad-sale отклоняют img; главная и /login отвечают 200; промо cmxzx4w6q00270cpbd6modkz3 удалено, записей с маркером нет.

**Баг:** сервер отклоняет (400) допустимое форматирование Telegram `<del>`, `<ins>`, `<strike>`, хотя `apps/api/src/telegram/shared/markup/telegram-markup.ts` сам читает `del`/`strike` как зачёркивание. Нужно: добавить три тега в `TELEGRAM_FORMATTED_HTML_ATTRIBUTES` (`packages/shared/src/telegram-formatted-html.ts`) без атрибутов и регрессионный тест; проверить, что превью и публикация их отображают.

проверено: 2026-12-23 12:08 UTC, версия 383500fc22acf9b40dc7329b5a5847bdd85b9afd (содержит 70d4bd46a). Workspace Test, Test Agent, маркер ZZ-367-20261223: промо с del/ins/strike создано и обновлено, сохранено байт в байт; del с cite, ins со style, strike с onclick, img, script, javascript: через entity и неизвестный тег отклонены (400) на create и update, DTO bot-ad тоже отклоняет; превью промо показывает зачёркивание и подчёркивание; размещение из промо только с formattedHtml (временный тестовый бот) опубликовано в «Test 2», в Telegram entities strikethrough, underline, strikethrough, text_link без литеральных тегов. Удалено: сообщения 442 и 443, пост cmy0370lz00fj0cr3uc91xm50, бот cmy036vkr00fd0cr3csd4xmx4 (с промо cmy036yhv00fg0cr3xbs0p5hi и ссылкой a859e437-1bbe-4d40-b9ac-ec81aee8b403), промо cmy034r1z00ee0cr3p81iu2yd; отсутствие проверено. MTProto-преобразование ins/strike на проде отдельно не проверялось (покрыто тестами).

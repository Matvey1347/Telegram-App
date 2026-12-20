---
id: 330
title: Санитизация formattedHtml в превью постов (stored XSS, frontend-01)
project: nexeloq
stage: 1
origin: agent
status: done
order: 330
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-frontend.md frontend-01
estimate: 3
---

# Санитизация formattedHtml в превью постов (stored XSS, frontend-01)

## Находка

- frontend-01 (high, security): `apps/web/src/components/features/telegram/telegram/telegram-post-preview.tsx:249-258` отдаёт `formattedHtml` в `dangerouslySetInnerHTML`; `telegram-formatted-html.ts:8-43` не фильтрует теги и атрибуты. Сервер принимает поле как произвольную строку (`apps/api/src/domains/growth/promos/dto.ts:25,50`, `telegram-bot-ads/bot-ads.dto.ts:81-84`, `telegram-ad-sales-transaction.dto.ts:456`). Потребители: `promo-card.tsx:51`, `promo-preview-modal.tsx:19`, `post-preview-modal.tsx:31`, `telegram-managed-post-editor.tsx:186`.

## Что исправить

- Один общий клиентский хелпер allowlist-санитизации перед вставкой: теги `b i u s a code pre blockquote span tg-spoiler tg-emoji`, `href` только `http`, `https`, `tg`, атрибуты по белому списку, все обработчики `on*` и `javascript:` вырезаются. Подключить во всех четырёх потребителях через `normalizeTelegramFormattedHtml`. Reuse: не плодить второй санитайзер. Около 150 строк с тестами. Серверная валидация поля вынесена в отдельную карточку с publication gate (см. depends-цепочку).

## Регрессионный тест

- Юнит на хелпер: `<img src=x onerror=...>`, `<script>`, `javascript:` в href, `style`/`on*` атрибуты, вложенные теги; сохранение разрешённых тегов и tg-spoiler/blockquote/pre; по компонентному тесту на каждого потребителя (в DOM нет опасных узлов).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. На локальном стеке сохранить промо с `formattedHtml`, содержащим `<img src=x onerror=...>`, открыть список и превью: скрипт не выполняется, разрешённое форматирование видно. Проверить экран около 390 px. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

проверено: 2026-12-20 UTC, версия api 5ef4490ed / web 02203052c (оба содержат коммит PR 3f91c5cd0), /api/health и /health отдают 200 с этой версией, сайт открывается (200); vitest санитайзера и post-preview-modal-xss: 9/9 зелёные (img onerror, script, javascript:, on*/style вырезаются, разрешённые теги сохранены). Записей на проде не создавалось, чистить нечего.

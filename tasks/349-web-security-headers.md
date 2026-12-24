---
id: 349
title: Next-хосты: заголовки безопасности, CSP сначала Report-Only (frontend-03)
project: nexeloq
stage: 1
origin: agent
status: done
order: 349
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-frontend.md frontend-03
estimate: 2
---

# Next-хосты: заголовки безопасности, CSP сначала Report-Only (frontend-03)

## Находка

- frontend-03 (medium, security): `apps/web/next.config.ts:25-53`, `apps/standalone/finance/web/next.config.ts`, `apps/web/src/proxy.ts:1-29`. Нет CSP, `frame-ancestors`/`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`. Возможно, заголовки добавляются на edge вне репозитория: сначала проверить.

## Что исправить

- `headers()` в обоих конфигах: `Content-Security-Policy-Report-Only`, `nosniff`, `Referrer-Policy`. Учесть inline-скрипты `apps/web/src/app/layout.tsx:42-43` (nonce или hash) и Mini App во фрейме Telegram (`frame-ancestors` должен его разрешать). Около 80 строк.

## Регрессионный тест

- Юнит на конфиг заголовков обоих хостов; Mini App-источники присутствуют в `frame-ancestors`.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально открыть обе страницы: заголовки в ответе, консоль без нарушений CSP для штатных экранов. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

проверено: 2026-12-22 UTC, версия 8eb9027e6fbb56a8940be3faacddb28f5e05caa7 (содержит коммит PR 63a264925, #1137), на проде www.nexeloq.com, /health и groshly.nexeloq.com отдают 200 с Content-Security-Policy-Report-Only (frame-ancestors с Telegram-источниками), X-Content-Type-Options: nosniff, Referrer-Policy: strict-origin-when-cross-origin; production:acceptance-preflight ok; тестовых данных не создавалось.

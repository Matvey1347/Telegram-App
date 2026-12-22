---
id: 372
title: Токен сессии в HttpOnly cookie вместо localStorage (security-05, срез после 350)
project: nexeloq
stage: 1
origin: owner
status: done
order: 372
depends: [350]
links: слова владельца 2026-12-19, GitHub #1255 и #1284, аудит 2026-12-20: docs/audits/2026-12-20-security-controls.md SECURITY-05 (medium); срез 2 из tasks/350-session-revoke-logout.md
estimate: 5
---

# Токен сессии в HttpOnly cookie вместо localStorage (security-05, срез после 350)

## Находка

- SECURITY-05 (medium, security): `apps/web/src/lib/features/identity/auth.ts:10,17` хранит bearer token в `localStorage`; любой скрипт в origin читает его, что усиливает XSS (330/367). Серверный отзыв сессии делает 350, эта карточка переносит хранение.

## Что исправить

- Совместимый этап: API выдаёт токен также в `HttpOnly; Secure; SameSite` cookie и принимает её (`jwt.strategy.ts`) наряду с Bearer; веб перестаёт читать и писать токен в `localStorage` (`withCredentials` уже включён в `transport.ts:10`); state-changing запросы защищены от CSRF (проверка Origin и SameSite). Bearer остаётся для существующих клиентов (Telegram Mini App, standalone), его снятие отдельным срезом. Если выходит за 300 строк, резать на API и web.

## Регрессионный тест

- Токен недоступен через `document.cookie` и `localStorage`; запрос с cookie проходит; cross-origin изменение без доверенного Origin отклоняется; logout очищает cookie; Bearer-клиенты работают.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально: войти, убедиться, что в `localStorage` нет токена, а запросы работают; cross-origin POST отклоняется; выход очищает cookie. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

проверено: 2026-12-21, версия f224a6abc2adaade5eab318313d9435ea3aab35d, на проде (Test Agent, записей не создавалось): вход выдаёт cookie session HttpOnly; Secure; SameSite=Lax, /auth/me проходит по cookie и по Bearer, без обоих 401; logout с чужим Origin и без Origin 403, с доверенным 201 и очищает cookie, после него /auth/me по cookie 401; web открывается 200.

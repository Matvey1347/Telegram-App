---
id: 357
title: Аудит 2026-12-20: low-пункты и maintainability
project: nexeloq
stage: 1
origin: agent
status: queued
order: 357
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-*.md
estimate: 4
---

# Аудит 2026-12-20: low-пункты и maintainability

## Состав

- Сводная карточка вместо отдельных: брать по несколько связанных пунктов в PR до 300 строк, каждый пункт с тестом там, где аудит его требует; закрытые пункты отмечать в файле.

- **backend**: backend-15 (low, суточный кеш `todayCache` удерживает истёкшие ключи, до 70 строк).

- **database**: database-06 (настройки уведомлений без FK на участника, до 150 строк), database-09 (дубль индекса дневной аналитики, `DROP INDEX CONCURRENTLY`, до 60 строк), database-11 (CHECK для статуса System Bot, до 100 строк), database-12 (устаревшее поле `maxReadyDrafts`, пометить без удаления, до 70 строк; при затрагивании планирования нужен PUBLICATION_RELIABILITY gate), database-13 (проверка `indisvalid` и `indisready` в `prisma-reconcile-baseline.mjs` и CI, до 100 строк).

- **database, medium без влияния на деньги/данные/безопасность**: database-07 (очистка журналов без лимита транзакции, до 260 строк, сначала EXPLAIN с индексом и без), database-10 (проверка CI на блокирующий `CREATE INDEX`, до 190 строк). Берутся первыми из этой карточки.

- **frontend**: frontend-05 (i18n: тосты API и настройки уведомлений, проверка CI против новых литералов, medium, по экрану на PR), frontend-06 (два механизма переводов, около 200 строк), frontend-08 (aria-label у кнопок-иконок и клавиатура у кликабельных строк, около 100 строк), frontend-09 (третий селектор `campaign-multi-value-select.tsx`, до 300 строк), frontend-10 (секундный таймер в листовой компонент, около 60 строк), frontend-11 (файлы 700-766 строк: `telegram-channels-api.ts`, `internal-finance-overview.tsx`, `ad-sales-page.tsx`, `cross-promotion-plan-modal.tsx`, `ad-sale-modal.tsx`, `icon-picker.tsx`; разбиение форм планирования требует PUBLICATION_RELIABILITY gate).

- **security**: security-03 (еженедельный отчёт `pnpm audit`, до 120 строк, без зависимости публикации и деплоя от реестра), security-04 (тест записи и чтения сессии MTProto реальным сервисом шифрования, до 100 строк).

- **telegram-publication**: telegram-publication-11 (лимит передач CRM по аккаунту, около 30 строк, ядро не затрагивает).

## Прогресс

- Закрыто: database-09 (дубль обычного индекса при UNIQUE убран, DROP INDEX CONCURRENTLY, тест на дубли в schema.prisma), database-13 (PR #1470: indisvalid и indisready у индекса remoteImportKey в reconcile и CI), database-10 (PR #1370: CI-проверка блокирующего CREATE INDEX и indisvalid/indisready), backend-15 (одна запись «сегодня» на workspace и зону, лимит 500 записей), database-07 (PR #1141: пакетная очистка журналов до 500 строк за проход, индексы `(status, createdAt)` CONCURRENTLY), telegram-publication-11 (передачи CRM и видеопотоки: 2 на аккаунт, 6 на процесс), security-04 (тест записи и чтения сессии MTProto настоящим шифрованием), frontend-10 (секундный таймер живёт в листовом отсчёте, список и карточка сделки не перерисовываются), frontend-08 (подписи у кнопок-иконок, название кампании открывает редактор с клавиатуры; модифицированный клик по посту в календаре и строки с видимым текстом не менялись). Остальные пункты открыты, сводка остаётся `queued`.

## Регрессионный тест

- По каждому пункту тест из соответствующего аудита; пункты без обязательного теста (frontend-08, frontend-10, telegram-publication-12 как мёртвый код) отмечены в PR.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. В каждом PR сценарий по пункту; файл карточки обновляется списком закрытых ID, сводка остаётся `queued`, пока не закрыты все пункты. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

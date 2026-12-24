---
id: 356
title: Проверить гипотезы аудита 2026-12-20
project: nexeloq
stage: 1
origin: agent
status: done
order: 356
depends: []
links: аудит 2026-12-20: docs/audits/2026-12-20-frontend.md H-1..H-5; docs/audits/2026-12-20-telegram-publication.md H1..H4; docs/audits/2026-12-20-database.md гипотезы; docs/audits/2026-12-20-backend.md гипотеза о пакетной оплате лидов; docs/audits/2026-12-20-security.md гипотезы
estimate: 3
---

# Проверить гипотезы аудита 2026-12-20

## Что сделать

- Каждую гипотезу подтвердить или закрыть измерением/тестом, найденные дефекты оформить отдельными карточками (по одной правке до 300 строк). Порядок: H-1 и H1 первыми.

- **frontend**: H-1 открытый редирект на логине: `normalizeAuthReturnTo` (`apps/web/src/lib/features/identity/auth.ts:60-66`) пропускает `/\evil.example` (юнит-тест подтверждает или закрывает, исправление около 10 строк); H-2 статический импорт `recharts` в `campaign-performance-cell.tsx:4` (анализатор бандла); H-3 мобильный вид 390 px (проверка в браузере); H-4 внешние `<img>` в превью постов `telegram-post-preview-content.tsx:138-152` (утечка IP зрителя); H-5 инвалидации мутаций (270 `useMutation`).

- **telegram-publication**: H1 умолчания `floodSleepThreshold` и `requestRetries` у `teleproto@1.228.5` (`M/telegram-mtproto-session.factory.ts:80-88`): проверять до карточки классификации отказов MTProto, она на неё опирается; H2 потеря `successful_payment` при разовом сбое (обработчики биллинга); H3 осиротевшая часть нативного расписания у многочастного поста (`telegram-mtproto-publish-post.ts:246-250`); H4 права в контроллерах `cross-promotion-plans` (24 маршрута), `mutual-promotion-folders` (16), `telegram-ad-sales-placement` (20): сверить по маршрутам.

- **database**: рост стоимости сортировки очереди уведомлений (`ai-posting-autopilot-delivery.ts:41-50`, индекс `(status, claimExpiresAt)`): план и доля ожидающих строк до добавления индекса; рост таблицы квитанций CRM (`telegram-crm-chat-receipts.service.ts:29-36`): срок идемпотентности и объём, квитанции не удалять до проверки повторов.

- **backend**: время ожидания пула при пакетной оплате лидов (`telegram-ad-sales-payments.ts:405`, лимит 100 сделок в `telegram-ad-sales-transaction.dto.ts:253`): замеры на 1, 10 и 100 сделках с разным числом размещений.

- **security**: сверить состав развёрнутых артефактов со сводкой зависимостей; полнота проверок владения, IDOR и ограничения перебора при всех способах входа (покрывается аудитами security-controls и tenant-isolation, они в отдельном заходе); статус приёма Monobank webhook (`tasks/51-monobank-payments.md:16-17`): сверить с контрактом провайдера.

## Регрессионный тест

- Для каждой подтверждённой гипотезы тест пишет карточка-исправление; здесь результат фиксируется в файле карточки (подтверждено, закрыто, нужны данные).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Результат по каждой гипотезе записан в этом файле: статус, доказательство (тест, замер, ссылка), номер новой карточки при подтверждении. Записей на проде нет. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

## Результаты проверки (2026-12-20)

| Гипотеза | Статус | Доказательство | Карточка |
|---|---|---|---|
| H-1 открытый редирект `normalizeAuthReturnTo` | подтверждено, исправлено в этом PR | `auth-return-to.test.ts`: 6 из 13 падали на `/\evil.example`, `/\t/…`, `/\n/…`; после правки зелёные | исправлено здесь |
| H-2 статический `recharts` | подтверждено чтением (нет `dynamic`) | `campaigns-table.tsx` импортирует ячейку статически; замер бандла нужен | 376 |
| H-3 мобильный вид 390 px | не подтверждено (381, 2026-12-21) | `node tools/measure/mobile-390.mjs https://www.nexeloq.com` (Chrome, 390×844, свежий профиль, вход Test Agent, workspace Test, только чтение): 17 маршрутов, `scrollWidth` = `clientWidth` = 390 везде, переполнений 0 (`pages=17 overflow=0`). 5 маршрутов редиректят (`/ad-sources`, `/advertising-channels` → `/telegram-channels`; `/promos` → `/ad-campaigns`; `/transactions`, `/accounts` → `/finance`; `/telegram-posts`, `/ai-posting` → пост); `/scheduled-tasks` имеет `table.w-max` внутри прокручиваемого контейнера. Локальный стек с бейджем LOCAL DATABASE: страницы без логина (`/login`, `/register`, `/forgot-password`) и оболочка `/dashboard`, `/channels` без переполнения. Локально (localhost:3310, бейдж LOCAL DATABASE, временный пользователь ZZ-381-20261221 в локальной БД, удалён): `ENV_USERS=<файл> node tools/measure/mobile-390.mjs http://localhost:3310` после входа: 17 маршрутов, `pages=17 overflow=0 closed=1` (на `/scheduled-tasks` локальный dev-стек закрывает страницу, замер не получен; на проде тот же маршрут измерен). Визуальная вёрстка не оценивалась, замер только горизонтального переполнения | — |
| H-4 внешние `<img>` в превью | подтверждено чтением | `telegram-post-preview-content.tsx:138-152`, `src` из текста поста без прокси | 377 |
| H-5 инвалидации мутаций | частично подтверждено (378, 2026-12-20) | скан 270 `useMutation` в `apps/web/src` и `products`: у 254 в блоке есть invalidate/setQueryData/onSuccess/refetch или `mutationLifecycle`; 16 без них, вручную разобрано 12: 10 ложные (обработка вне окна скана, чтение без записи, как `ai-posting-channel-analysis.tsx`), `crm-history-repair-button.tsx:14` меняет сообщения CRM и не обновляет кэш; 4 (`notification-center` ×3 через `mutationLifecycle`, push-подписка) не проверены глубже | 379 |
| H1 `floodSleepThreshold`/`requestRetries` | подтверждено: библиотека спит сама | `teleproto@1.228.5` `telegramBaseClient.js:98,105`: `requestRetries: 5`, `floodSleepThreshold: 60`; фабрика не задаёт, значит FLOOD_WAIT до 60 с внутри клиента не доходит до кода, а до 5 повторов; `users.js:75` бросает только при `seconds > 60`. Учесть в 360 | 360 (зависимость снята) |
| H2 потеря `successful_payment` | закрыто как дубль | повторная обработка упавших обновлений: задача 355 | 355 |
| H3 осиротевшая часть расписания | подтверждено чтением | `telegram-mtproto-publish-post.ts:217-257`: id первой части теряются при сбое второй | 375 |
| H4 права маршрутов | частично подтверждено | `cross-promotion-plans` 15 блоков, без `@VpPermission` только `GET :id/bot-notification-preview`; `mutual-promotion-folders` без политики 3 GET (`list`, `invite-link-options`, `:id`); все читают через `workspaceId` пользователя, межтенантного IDOR нет, но нет проверки права чтения; `telegram-ad-sales-placement` 20 из 20 маршрутов вызывают `access.require*`. Доводить в 354 | 354 |
| БД: сортировка очереди уведомлений | закрыто, не подтверждено (378) | `EXPLAIN ANALYZE` на временной схеме, 500 000 строк, 2% PENDING/FAILED (10 000): план Bitmap Scan по `(status, claimExpiresAt)` + top-N heapsort, 6,7 мс, 3677 буферов; время растёт с числом ожидающих строк, не с общим объёмом. Индекс `(status, nextAttemptAt)` убран миграцией `20261108130000`, сортировка идёт в памяти. Порог пересмотра: >100 000 ожидающих строк. Схема удалена | — |
| БД: рост квитанций CRM | подтверждено чтением (378) | `telegram-crm-chat-receipts.service.ts:29-36`: очистка 30 дней исключает `kind = 'TEXT'`, срок идемпотентности для TEXT не ограничен; строка ≈ 600 байт (локально); объём на проде не снимался (прод запрещён задачей). Рост = 1 строка на ручную отправку, без верхней границы | 380 |
| backend: пул при пакетной оплате лидов | не подтверждено (381) | `telegram-ad-sales-payments.ts:405-478`: одна `Serializable`-транзакция, одно соединение, таймаут 30 с, на сделку ≈ 5+P запросов (P размещений): 100 сделок ≈ 800-1000 последовательных запросов; исчерпание пула одним запросом невозможно, риск — конфликты Serializable и 30 с при медленной сети. Замер 381 (локальная БД `ad_sales_qa_381`, `payLeads`, 2 лида на сделку): 1 сделка 44 мс, 10 — 72 мс, 100 — 561 мс, 100 сделок × 5 размещений — 875 мс; бюджет 30 с с запасом ×30, конфликтов Serializable нет (один писатель). Не подтверждено; тест `telegram-ad-sales-lead-payments.scale.integration.spec.ts` | — |
| security: Monobank webhook | нужны данные: контракт не сверён (378) | приёма нет: влит только матчер (#888, срез 1 задачи 51), контроллера нет. Контракт провайдера (по документации Monobank, офлайн не сверено): подписи нет, секрет в пути URL, ответ 200 нужен на каждое событие, иначе повтор через 60 с и 600 с, затем отключение; при реализации среза 2 отвечать 200 и на дубли/несопоставленные платежи | — |
| security: состав артефактов против сводки зависимостей | подтверждено замером (381) | `docker build --build-arg BUILD_TARGET=progress .` (шаг `pnpm install` как в деплое, сборки приложений пропущены) + `tools/measure/image-composition.sh`: `/app` 1 393 340 KiB, `node_modules` 1 294 440 KiB, 1210 пакетов в `.pnpm`; dev-пакеты присутствуют: vitest 2, vite 2, tinypool 1, handlebars 1, jest 1, typescript 1, eslint 1, playwright-core 1 (то есть «только development» из сводки в образе есть); `tasks`+`docs` 22 860 KiB; `.env*` файлов 0. Сжатый образ 490 675 672 байт. Не измерено: полный образ с `BUILD_TARGET=all` (сборки API/web/Finance), отдельная карточка на `pnpm deploy --prod` не заведена. Свежий `pnpm audit` (без разбивки prod/dev): 6 critical (`tinypool` ×2, `handlebars` ×2, `vite`) | — |
проверено: 2026-12-20 UTC, версия 78d1cce5764fc3972d2c86682aa03d4217997d77 (api) / 02203052c01545e50a1976cbbac958c1f68f6e10 (web), оба содержат d2f673e4a; приложение открывается (200), `normalizeAuthReturnTo` на main отклоняет `/\evil.example`, `/\t/…`, `/\n/…`, `//…` и пропускает `/campaigns?x=1`; карточки 375-378 есть; записей на проде нет.

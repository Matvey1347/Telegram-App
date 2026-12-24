---
id: 31
title: Роли: инвестор, владелец, продавец, контент-менеджер
project: nexeloq
stage: 1
status: in_progress
order: 88
depends: []
links: 
estimate: 6
---
Инвестор видит только экраны с цифрами и графиками, без кнопок изменения и удаления. Владелец может и инвестировать, и работать на бизнес. Продавец продаёт рекламу и ВП, может получать зарплату. Контент-менеджер (уже сделан правильно) отвечает только за контент и может получать зарплату. Права проверяются на API, не только в UI.

## Прогресс
- Срез 1 (PR #671, влит): пресеты ролей investor/seller/contentManager, `GET /workspace-roles/presets`.
- Срез 2a: права на API для сетей каналов (`channels.create/editAny/deleteAny`) и шаблонов сообщений (`posts.create/editAny/deleteAny`); инвестор (только view) получает 403.
- Срез 2a (PR #715, влит): сети каналов и шаблоны сообщений.
- Срез 2b: каталог/цены/политика ad-sales требуют `adSales.sales.manage`.
- Срез 2c: запись в рекламные кампании требует advertising.create/edit*/delete*; инвестор получает 403.
- Срез 3a: кнопки «Preset: Investor/Seller/Content manager» в редакторе новой роли.
- Срез 3b: `workspaceCan` в вебе; экран кампаний скрывает создать/правка/удалить без прав (инвестор видит только цифры).
- Срез 4: CRUD каналов и создание/правка/удаление управляемых постов на API (`channels.*`, `posts.create/editAny/deleteAny`).
- Срез 4 (PR #738): каналы и посты; импорт каналов (`channels.create`) и синхронизация постов (`posts.editAny`) тоже требуют прав.
- Срез 5: `/promos` (создание, правка, архив, удаление, загрузка картинки) требует advertising.create/editAny/deleteAny.
- Срез 4 (PR #738) и срез 5 (PR #791) влиты: каналы, посты, импорт, синхронизация, промо.
- Срез 6: `telegram-bots` (создание, правка, токены, рантайм, удаление, профиль системных ботов) требует `bots.*` / `systemBots.manage`.
- Срез 7: `telegram-system-bot` — импорт постов и предпросмотр требуют `posts.create`, привязка/отвязка группы уведомлений `systemBots.manage`; личные подключения и подписки открыты всем.
- Срез 8: `bot-billing` (провайдеры → `bots.manageCredentials`; планы, цены, гранты, купоны, профиль → `bots.editAny`) и `bot-ads` (запись → `bots.editAny`). `telegram-user-accounts` уже закрыт гардом `mtproto.manage*` (R9157).
- Срез 9: `content-hypotheses` (`posts.create/editAny/deleteAny`) и `ad-hypotheses` (`advertising.create/editAny/deleteAny`). `post-batches`, `publication-schedules`, `ai-posting` оставлены на отдельный срез с регрессиями публикации (PUBLICATION_RELIABILITY.md).
- Срез 10: `workspace-creatives` — создание `advertising.create`, удаление `advertising.deleteAny`; комментарии и чтение открыты участникам. `support` уже закрыт `scope()` (только owner/admin).
- Срез 10 (PR #933, влит): `workspace-creatives` (создание → `advertising.create`, удаление → `advertising.deleteAny`); `support` уже закрыт `scope()`.
- Срез 11: аудит CRM, lead-discovery и ad-sales (2026-12-19): права там проверяются в сервисах (`adSales.crm.*`, `adSales.leads.*`, `adSales.sales.*`, `requireSale/requireCreate`), контроллерные «пробелы» были ложными. Реальная дыра одна: `POST telegram-ad-sales/quotes` пишет снимок цены без проверки, теперь `adSales.sales.create`.
- Срез 12: `telegram-post-batches` (создание, импорт, отправка → `posts.create`/`posts.editAny`, удаление → `posts.deleteAny`) и `telegram-publication-schedules` (создание, правка, удаление, назначение каналу → `channels.editAny`). Проверка только на HTTP-контроллерах: воркеры публикации, claims и дедлайны не затронуты.
- Срез 13: ai-posting (настройки, импорт, генерация, тестовые прогоны, ритм, классификация эффективности): создание/генерация → `posts.create`, правка/очистка/ревью → `posts.editAny`. Анализ канала, референсов и автопилот уже закрыты в сервисах.
- Срез 14: UI библиотеки промо скрывает создание, изменение, архивирование, удаление и отправку без соответствующих прав; прямая ссылка не открывает редактор без права изменения.
- Срез 15: список каналов (`/telegram-channels`) скрывает «Import», «Create network» и «Refresh public data» без `channels.create`, «Archive/Restore channel» без `channels.editAny`, «Delete channel» без `channels.deleteAny`.
- Срез 16: API требует прав на рекламный анализ внешнего канала (`advertising.create`; правка/удаление — свои по `editOwn/deleteOwn`, любые по `editAny/deleteAny`), синхронизации канала и снимок аудитории (`channels.editAny`), ручные метрики и проверку Telegram ID постов (`posts.editAny`). UI без прав скрывает эти кнопки, настройки и синхронизацию канала, правку/удаление сети.
- Осталось (по одному срезу, через `workspaceCan`): экран финансов (после слияния переделки #9710, чтобы не конфликтовать), экраны постов, CRM и продаж, рекламные источники/каналы.

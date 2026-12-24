# Аудит защитных контролей — 2026-12-20

База: `68c0bb3748857c42f27942d6712141826b72dce8` (`origin/main` на начало работы). Только статический анализ исходников; production, БД и секреты не открывались. Ревью **не завершено**: инвентарь ниже содержит явно перечисленные непроверенные кандидаты. Совпадение с поисковым выражением не означает уязвимость, а отсутствие совпадения не доказывает отсутствие других маршрутов. Не считать отчёт полным security sign-off.

## Подтверждённые находки

### SECURITY-01 — high, security: HTML промо исполняется в предпросмотре

`apps/api/src/domains/growth/promos/dto.ts:25`, `:50` принимают произвольную строку `formattedHtml`; `apps/api/src/domains/growth/promos/promos.service.ts:270`, `:317` сохраняют значение. `apps/web/src/components/features/growth/ad-campaigns/promo-preview-modal.tsx:19`, `:99` передают его в `apps/web/src/components/features/telegram/telegram/telegram-post-preview.tsx:253`. `apps/web/src/components/features/telegram/telegram/telegram-formatted-html.ts:8` делает замены форматирования, но не удаляет активные теги и обработчики. Дополнительные вставки того же значения: `apps/web/src/components/features/telegram/telegram/editable-telegram-preview-text.tsx:100`, `:114`, `:141`. DTO `apps/api/src/domains/telegram/telegram-bot-ads/bot-ads.dto.ts:84` и `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-transaction.dto.ts:456` также принимают строки без allowlist; все пути от них до DOM ещё не проверены.

Сценарий: участник с правом создавать или изменять промо сохраняет HTML с обработчиком события; при просмотре промо другим участником браузер вставляет его в DOM. Исправление: санитизировать все пути в DOM общей проверенной allowlist Telegram-тегов, атрибутов и схем URL, включая ранее сохранённые значения; валидировать вход на сервере, не полагаясь только на DTO. Отдельный PR ≤300 строк. Тест: через API сохранить активный HTML, открыть оба режима предпросмотра, убедиться в отсутствии исполнения и сохранении разрешённого форматирования. Риск публикации: не менять транспорт, claims или планирование; изменения общего преобразования публикационного HTML выделить и пропустить через PUBLICATION_RELIABILITY gate.

### SECURITY-02 — high, security: публикация скачивает произвольные HTTP-адреса

`apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-media-storage.service.ts:99` принимает media URL и в `:125` проверяет только схему HTTP(S). `apps/api/src/telegram/shared/mtproto/telegram-mtproto-publish-post.ts:185` передаёт их загрузчику; `apps/api/src/telegram/shared/mtproto/telegram-mtproto-publish-image.ts:119`, `:177` запрашивают адрес без ограничения конечного хоста или адресов DNS, причём стандартный fetch следует перенаправлениям. При публикации управляемый пользователем URL может вызвать серверный запрос во внутреннюю сеть; тело ответа, проходящее дальнейшие проверки, может попасть в публикуемое медиа. Разрешить только нужные источники либо реализовать безопасный публичный fetch с проверкой каждого DNS-адреса и redirect и привязкой соединения к проверенному адресу. Отдельный PR ≤300 строк; тесты на loopback, приватные IPv4/IPv6, redirect и DNS rebinding плюс допустимые CDN. Затрагивает транспорт: **требует PUBLICATION_RELIABILITY gate**, без новых задержек или глобальных блокировок публикации.

### SECURITY-03 — high, security: нет прикладного ограничения попыток входа

`apps/api/src/domains/identity/auth/auth.controller.ts:25` вызывает login без ограничения; `apps/api/src/domains/identity/auth/auth.service.ts:154` проверяет пароль, не ограничивая число попыток. Для сброса пароля в контроллере есть отдельный limiter, но для login нет; глобальный limiter в изученной инициализации API не обнаружен. Серия попыток подбора пароля доходит до bcrypt. Исправление: распределённый limiter по аккаунту и доверенному IP с ограниченным сроком хранения и устойчивостью к обходу через несколько инстансов. Отдельный PR ≤300 строк. Тест: превышение предела, независимость разных субъектов, истечение окна и работа за доверенным proxy. Риск публикации: нет. Внешний ingress не проверялся, поэтому утверждение относится к приложению.

### SECURITY-04 — medium, security: logout не отзывает серверный JWT

`apps/web/src/lib/features/identity/auth.ts:68` только удаляет локальное значение, а `apps/api/src/domains/identity/auth/auth.module.ts:19` выдаёт JWT на 7 дней. `apps/api/src/domains/identity/auth/jwt.strategy.ts:20` сверяет версию пользователя, но logout её не меняет и серверного маршрута logout в `auth.controller.ts` нет. Скопированный до выхода токен продолжает действовать до истечения срока или другого изменения версии. Исправление: серверный отзыв конкретной сессии с проверкой при каждом запросе и очисткой клиента; определить политику остальных устройств. Отдельный PR ≤300 строк. Тест: после logout прежний токен получает отказ, другая сессия сохраняется согласно политике. Риск публикации: нет.

### SECURITY-05 — medium, security: access token доступен JavaScript

`apps/web/src/lib/features/identity/auth.ts:10`, `:17` хранят bearer token в `localStorage`; любой исполняющийся в origin скрипт может его прочитать, что усиливает SECURITY-01. Требуемый контроль: хранить серверную сессию в `HttpOnly`, `Secure` cookie с подходящими SameSite и защитой state-changing запросов от CSRF; учесть существующих клиентов. Отдельный PR ≤300 строк на каждый совместимый этап миграции. Тест: токен недоступен JS, легитимные запросы работают, cross-origin изменение отклоняется. Риск публикации: нет.

### SECURITY-06 — medium, security: публичная загрузка изображений доверяет типу отправителя

`apps/api/src/domains/growth/promos/promos.controller.ts:44` ограничивает размер, но `apps/api/src/domains/growth/promos/promos.service.ts:468` принимает любые байты, расширение и `file.mimetype` и сохраняет их как публичный объект. `apps/api/src/domains/operations/icons/icons.service.ts:174` проверяет только предоставленный клиентом префикс `image/` и затем также загружает исходные байты. Авторизованный пользователь может загрузить произвольный файл под заявленным типом изображения; исполнение зависит от домена хранилища и браузера, оно здесь не доказано. Исправление: распознавать формат по содержимому, разрешить необходимые растровые форматы и по возможности перекодировать, назначать тип и расширение на сервере. Отдельные PR ≤300 строк. Тест: отклонить HTML/SVG и поддельный MIME, принять допустимые изображения и проверить размер. Риск публикации: сами endpoints не меняют claims/transport; изменение общей обработки медиа публикации вынести под PUBLICATION_RELIABILITY gate.

## Гипотезы и ограничения

- CSP и другие защитные заголовки не заданы в изученных `apps/web/next.config.ts`, `apps/standalone/finance/web/next.config.ts` и `apps/api/src/main.ts`; наличие заголовков на внешнем proxy/CDN не проверено. Поэтому отсутствие CSP в production не установлено.
- Лимиты на Telegram login/code, журналы и ответы с PII, остальные пути хранения секретов, Monobank и все DTO HTML требуют отдельной проверки. Ни один секрет не считывался.
- Поиски ниже — воспроизводимый инвентарь кандидатов, а не семантически полный перечень: нестандартные обёртки HTTP/SQL, конфигурация внешнего ingress и динамические маршруты могут не совпасть с выражениями.

## Покрытие по чек-листу

Счётчики относятся к явно перечисленным единицам, а не к доказанному числу всех способов эксплуатации. «Проверено» означает проверку только указанного аспекта; многосоставные цепочки и файлы из последующего инвентаря не считаются полностью проверенными.

| Пункт | Найдено / проверено / с дефектами | Что проверено и что осталось |
|---|---:|---|
| 1. Вебхуки | 6 обнаруженных контроллеров / 2 / 0 | Finance Telegram: secret до обработки, constant-time, при отсутствии dispatcher отказ; System Bot: secret до claim, update-id claim. Stripe обоих продуктов, runtime bot и support — частично проверены, для полного sign-off ниже как непроверенные; Monobank и другие маршруты требуется выявить семантически. |
| 2. Аутентификация | 5 рассмотренных потоков / 3 / 3 | login, logout и хранение токена — SECURITY-03–05. Groshly initData: подпись и срок 300 секунд проверены точечно, отзыв и остальные точки входа не проверены; OTP/Telegram login и инфраструктурный rate limit остаются. |
| 3. Секреты | 2 рассмотренных записи / 2 / 0 | Запись bot token: `telegram-bot-runtime.service.ts:136`; запись MTProto session: `telegram-user-account-login-finalizer.ts:52`; обе используют encryption service. Это не проверка всех записей, ответов, логов и ошибок. Ниже — непроверенные файлы-кандидаты. |
| 4. Ввод | См. машинные счётчики ниже | Два downloader в SECURITY-02 проверены, остальные fetch/SQL — не проверены; единственный найденный импорт `child_process` проверен: `execFile` с фиксированной программой и сгенерированными путями. Перечень кандидатов ниже. |
| 5. HTML, заголовки, CORS, cookies | См. машинные счётчики HTML ниже | Найдено четыре вставки `formattedHtml` с одним общим дефектом SECURITY-01; остальные вставки и их источники перечислены ниже как непроверенные. Конфиги Next и API bootstrap просмотрены частично; внешние заголовки, полная CORS/cookie политика не проверены. |
| 6. Загрузки | 6 `FileInterceptor` / 2 / 2 | Promo и icons: SECURITY-06. Workspace creatives, CRM chat, bot avatar, managed post media частично рассмотрены; полный анализ типа, пути, размера и downstream ниже не завершён. Другие способы загрузки не исключены. |
| 7. Роли | 3 действия / 3 / 0 | Удаление workspace требует owner (`workspaces.service.ts:353`); назначение owner проверяет текущую роль (`workspace-members.service.ts:555`); MTProto guard проверяет manageAny/manageOwn (`telegram-user-accounts.guard.ts:30`). Проверены только прямые проверки, не конкурентность, альтернативные маршруты или вся модель прав. |

## Инвентарь непроверенного

Единица машинного поиска для HTTP/SQL/HTML — совпавшая строка; многострочные конструкции и алиасы могут отсутствовать. Перечислены все совпадения, кроме явно отмеченных проверенных; часть уже просмотрена поверхностно, но не закрыта как полный контроль. Для секретов единица — файл, поскольку одно совпадение не охватывает все потоки данных. В инвентарь не включены тесты и фикстуры.

Непроверенные вебхуки: `apps/api/src/domains/telegram/bot-billing/stripe-webhook.controller.ts`, `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-runtime.controller.ts`, `apps/api/src/domains/telegram/telegram-support/support.controller.ts`, `apps/standalone/finance/api/src/billing/finance-billing.controller.ts` (Stripe); дополнительно найти и проверить все прочие callbacks и Monobank. Непроверенные auth-точки: `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-accounts.controller.ts` (start/code/password/QR), `apps/standalone/finance/api/src/identity/finance-auth.controller.ts`, `apps/standalone/finance/api/src/identity/finance-session.service.ts`, `apps/api/src/domains/identity/auth/password-reset-rate-limit.service.ts` и внешняя инфраструктура. Непроверенные загрузки: `apps/api/src/domains/workspace/workspace-creatives/workspace-creatives.controller.ts`, `apps/api/src/domains/telegram/telegram-crm/telegram-crm-chat.controller.ts`, `apps/api/src/domains/telegram/telegram-bots/core/telegram-bots.controller.ts`, `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-media.controller.ts`.

### HTTP-клиенты: найдено 45, проверено 2, с дефектами 2; непроверено 43

- `apps/api/src/common/historical-exchange-rate.service.ts:49`
- `apps/api/src/common/historical-exchange-rate.service.ts:183`
- `apps/api/src/common/historical-exchange-rate.service.ts:241`
- `apps/api/src/common/object-storage/b2-object-storage.service.ts:117`
- `apps/api/src/common/object-storage/b2-object-storage.service.ts:137`
- `apps/api/src/common/object-storage/b2-object-storage.service.ts:194`
- `apps/api/src/common/object-storage/b2-object-storage.service.ts:237`
- `apps/api/src/common/object-storage/b2-object-storage.service.ts:256`
- `apps/api/src/domains/finance/currencies/currencies.service.ts:153`
- `apps/api/src/domains/growth/promos/promos.service.ts:401`
- `apps/api/src/domains/growth/promos/promos.service.ts:420`
- `apps/api/src/domains/growth/promos/promos.service.ts:449`
- `apps/api/src/domains/growth/promos/promos.service.ts:476`
- `apps/api/src/domains/operations/ai/ai-provider.ts:300`
- `apps/api/src/domains/operations/icons/icons.service.ts:179`
- `apps/api/src/domains/operations/icons/icons.service.ts:198`
- `apps/api/src/domains/operations/icons/icons.service.ts:227`
- `apps/api/src/domains/operations/icons/icons.service.ts:254`
- `apps/api/src/domains/telegram/telegram-bots/core/configured-bot-analytics.service.ts:193`
- `apps/api/src/domains/telegram/telegram-bots/core/configured-bot-analytics.service.ts:224`
- `apps/api/src/domains/telegram/telegram-bots/core/configured-bot-analytics.service.ts:256`
- `apps/api/src/domains/telegram/telegram-bots/core/configured-bot-analytics.service.ts:304`
- `apps/api/src/domains/telegram/telegram-bots/core/configured-bot-analytics.service.ts:364`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-runtime-check.service.ts:63`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-source.service.ts:679`
- `apps/api/src/domains/telegram/telegram-custom-emoji/telegram-custom-emoji-storage.service.ts:38`
- `apps/api/src/domains/telegram/telegram-custom-emoji/telegram-custom-emoji-storage.service.ts:56`
- `apps/api/src/domains/telegram/telegram-custom-emoji/telegram-custom-emoji-storage.service.ts:107`
- `apps/api/src/domains/telegram/telegram-custom-emoji/telegram-custom-emoji-storage.service.ts:126`
- `apps/api/src/maintenance/production-operator-publication.service.ts:203`
- `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:94`
- `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:103`
- `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:369`
- `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:452`
- `apps/api/src/telegram/shared/bot/telegram-bot-api.client.ts:466`
- `apps/api/src/telegram/shared/emoji/channel-avatar-emoji-api.ts:155`
- `apps/api/src/telegram/shared/mtproto/production-operator-send-relay.ts:25`
- `apps/api/src/telegram/shared/mtproto/production-recovery-mtproto-relay.ts:63`
- `apps/standalone/finance/api/src/telegram/finance-telegram-bot-api.client.ts:57`
- `apps/standalone/finance/api/src/telegram/finance-telegram-bot-api.client.ts:84`
- `apps/standalone/finance/api/src/telegram/finance-telegram-bot-api.client.ts:104`
- `apps/standalone/finance/api/src/telegram/finance-telegram-bot-api.client.ts:113`
- `apps/standalone/finance/api/src/telegram/finance-telegram-bot-api.client.ts:148`

### Raw SQL: найдено 285, проверено 0, с дефектами 0; непроверено 285

- `apps/api/src/common/currency-conversion.service.ts:170`
- `apps/api/src/common/currency-conversion.service.ts:258`
- `apps/api/src/common/currency-conversion.service.ts:269`
- `apps/api/src/common/schema-bootstrap.service.ts:13`
- `apps/api/src/common/schema-bootstrap.service.ts:22`
- `apps/api/src/common/schema-bootstrap.service.ts:31`
- `apps/api/src/common/schema-bootstrap.service.ts:46`
- `apps/api/src/common/schema-bootstrap.service.ts:51`
- `apps/api/src/common/schema-bootstrap.service.ts:56`
- `apps/api/src/common/schema-bootstrap.service.ts:61`
- `apps/api/src/common/schema-bootstrap.service.ts:66`
- `apps/api/src/common/schema-bootstrap.service.ts:71`
- `apps/api/src/common/schema-bootstrap.service.ts:76`
- `apps/api/src/common/schema-bootstrap.service.ts:81`
- `apps/api/src/common/schema-bootstrap.service.ts:86`
- `apps/api/src/common/schema-bootstrap.service.ts:91`
- `apps/api/src/common/schema-bootstrap.service.ts:96`
- `apps/api/src/common/schema-bootstrap.service.ts:101`
- `apps/api/src/common/schema-bootstrap.service.ts:106`
- `apps/api/src/common/schema-bootstrap.service.ts:111`
- `apps/api/src/common/schema-bootstrap.service.ts:120`
- `apps/api/src/common/schema-bootstrap.service.ts:127`
- `apps/api/src/common/schema-bootstrap.service.ts:134`
- `apps/api/src/common/schema-bootstrap.service.ts:139`
- `apps/api/src/common/schema-bootstrap.service.ts:144`
- `apps/api/src/common/schema-bootstrap.service.ts:149`
- `apps/api/src/common/schema-bootstrap.service.ts:154`
- `apps/api/src/common/schema-bootstrap.service.ts:159`
- `apps/api/src/common/schema-bootstrap.service.ts:164`
- `apps/api/src/common/schema-bootstrap.service.ts:169`
- `apps/api/src/common/schema-bootstrap.service.ts:174`
- `apps/api/src/common/schema-bootstrap.service.ts:179`
- `apps/api/src/common/schema-bootstrap.service.ts:184`
- `apps/api/src/common/schema-bootstrap.service.ts:189`
- `apps/api/src/common/schema-bootstrap.service.ts:194`
- `apps/api/src/common/schema-bootstrap.service.ts:199`
- `apps/api/src/domains/finance/currencies/currencies.service.ts:77`
- `apps/api/src/domains/finance/currencies/currencies.service.ts:107`
- `apps/api/src/domains/finance/currencies/currencies.service.ts:134`
- `apps/api/src/domains/finance/finance-categories/finance-category-statistics.service.ts:36`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:25`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:27`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:34`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:37`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:40`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:55`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:94`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:127`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:133`
- `apps/api/src/domains/finance/transactions/transaction-channel-link.ts:145`
- `apps/api/src/domains/growth/ad-campaigns/ad-campaign-admission-analytics.service.ts:512`
- `apps/api/src/domains/growth/ad-campaigns/ad-campaign-admission-analytics.service.ts:637`
- `apps/api/src/domains/growth/ad-campaigns/ad-campaign-admission-events.ts:86`
- `apps/api/src/domains/growth/ad-campaigns/ad-campaign-cost-order.ts:29`
- `apps/api/src/domains/growth/ad-campaigns/ad-campaign-invite-window-sync.ts:55`
- `apps/api/src/domains/growth/ad-campaigns/ad-campaign-list-history-summary.ts:54`
- `apps/api/src/domains/growth/ad-campaigns/ad-campaign-list-read.service.ts:196`
- `apps/api/src/domains/growth/ad-campaigns/ad-campaign-promo-storage.ts:38`
- `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-lock.ts:43`
- `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-lock.ts:45`
- `apps/api/src/domains/growth/mutual-promotion-folders/mutual-promotion-boundary.service.ts:16`
- `apps/api/src/domains/growth/mutual-promotion-folders/mutual-promotion-boundary.service.ts:68`
- `apps/api/src/domains/growth/mutual-promotion-folders/mutual-promotion-read.service.ts:141`
- `apps/api/src/domains/identity/auth/auth.service.ts:118`
- `apps/api/src/domains/operations/ai/ai-admission.service.ts:187`
- `apps/api/src/domains/operations/ai/ai-admission.service.ts:313`
- `apps/api/src/domains/operations/ai/ai-settlement.service.ts:155`
- `apps/api/src/domains/operations/ai/ai-usage-aggregate.ts:40`
- `apps/api/src/domains/operations/ai/ai-usage-aggregate.ts:46`
- `apps/api/src/domains/operations/ai/ai-usage-aggregate.ts:55`
- `apps/api/src/domains/operations/ai/ai-usage-aggregate.ts:92`
- `apps/api/src/domains/operations/ai/ai-usage-read.service.ts:71`
- `apps/api/src/domains/operations/ai/ai-usage-read.service.ts:74`
- `apps/api/src/domains/operations/ai/ai-usage-read.service.ts:224`
- `apps/api/src/domains/operations/ai/ai-usage-retention.service.ts:19`
- `apps/api/src/domains/operations/ai/ai-usage-retention.service.ts:27`
- `apps/api/src/domains/operations/ai/ai-usage-retention.service.ts:39`
- `apps/api/src/domains/operations/ai/ai-usage-retention.service.ts:49`
- `apps/api/src/domains/operations/dashboard/dashboard-comparison-estimate.ts:42`
- `apps/api/src/domains/operations/dashboard/dashboard-comparison-estimate.ts:58`
- `apps/api/src/domains/operations/dashboard/dashboard-comparison-estimate.ts:68`
- `apps/api/src/domains/operations/dashboard/dashboard-comparison-observations.ts:32`
- `apps/api/src/domains/operations/dashboard/dashboard-comparison-observations.ts:65`
- `apps/api/src/domains/operations/dashboard/dashboard-insights-read.service.ts:58`
- `apps/api/src/domains/operations/dashboard/dashboard-insights-read.service.ts:122`
- `apps/api/src/domains/operations/dashboard/dashboard-mutual-promotion.ts:17`
- `apps/api/src/domains/operations/dashboard/dashboard-request-links.ts:20`
- `apps/api/src/domains/operations/notifications/operations-notification-due.service.ts:23`
- `apps/api/src/domains/operations/notifications/operations-notification-due.service.ts:97`
- `apps/api/src/domains/operations/notifications/operations-notification-store.service.ts:57`
- `apps/api/src/domains/operations/notifications/operations-web-push.service.ts:201`
- `apps/api/src/domains/operations/scheduled-tasks/due-task-schedule.ts:191`
- `apps/api/src/domains/operations/scheduled-tasks/due-task-schedule.ts:194`
- `apps/api/src/domains/operations/scheduled-tasks/due-task-schedule.ts:406`
- `apps/api/src/domains/telegram/bot-billing/bot-billing-analytics.service.ts:290`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-campaign-history.ts:22`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-bulk.service.ts:185`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-crm-contact-methods.ts:33`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-crm-contact-methods.ts:90`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-crm-task-schedule.ts:9`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-crm-task-schedule.ts:26`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-crm-task-validation.ts:13`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-crm-task-validation.ts:45`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-pricing-reader.ts:101`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-pricing-reader.ts:300`
- `apps/api/src/domains/telegram/telegram-bot-ads/bot-ads-read.ts:194`
- `apps/api/src/domains/telegram/telegram-bot-ads/bot-ads-read.ts:209`
- `apps/api/src/domains/telegram/telegram-bot-ads/bot-ads.service.ts:459`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-ad-attribution.ts:27`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-ad-attribution.ts:67`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-delivery-claim.ts:6`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-delivery-claim.ts:62`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-delivery-claim.ts:73`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-delivery-claim.ts:118`
- `apps/api/src/domains/telegram/telegram-channel-networks/telegram-network-performance-history.service.ts:51`
- `apps/api/src/domains/telegram/telegram-channel-networks/telegram-network-performance-history.service.ts:77`
- `apps/api/src/domains/telegram/telegram-channels/channel-avatar-emoji.service.ts:43`
- `apps/api/src/domains/telegram/telegram-channels/post-groups.helpers.ts:165`
- `apps/api/src/domains/telegram/telegram-channels/post-groups.helpers.ts:204`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-analytics.service.ts:58`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-analytics.service.ts:70`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-analytics.service.ts:79`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-analytics.service.ts:88`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-analytics.service.ts:121`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-analytics.service.ts:140`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-autopilot-costs.ts:18`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-channel-evidence.ts:30`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-channel-evidence.ts:69`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting-structure.service.ts:150`
- `apps/api/src/domains/telegram/telegram-channels/telegram-ai-posting.service.ts:439`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-ad-pricing-read.service.ts:69`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-audience-trend-read.service.ts:70`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-catalog.service.ts:91`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-catalog.service.ts:99`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-gpt-context-exporter.service.ts:359`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-lifecycle.service.ts:267`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-lifecycle.service.ts:271`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-performance-history.service.ts:107`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-performance-history.service.ts:144`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-publication-check-due.service.ts:206`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-reminders-due.service.ts:154`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:56`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:67`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:72`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:115`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:145`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:190`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:225`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:226`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:231`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts:293`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-traffic-attribution-read.service.ts:119`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-traffic-attribution-read.service.ts:282`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-traffic-period.ts:26`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-membership.service.ts:158`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-persistence.service.ts:195`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-persistence.service.ts:199`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-persistence.service.ts:223`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-persistence.service.ts:253`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-persistence.service.ts:256`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-persistence.service.ts:269`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-persistence.service.ts:275`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-draft-editorial.ts:37`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-draft-editorial.ts:84`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-revision.store.ts:124`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-revision.store.ts:128`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-revision.store.ts:178`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-revision.store.ts:204`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-revision.store.ts:335`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-revision.store.ts:377`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-revision.store.ts:421`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.service.ts:202`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.service.ts:110`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-send-journal.service.ts:112`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-synthetic-read.service.ts:46`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-synthetic-read.service.ts:65`
- `apps/api/src/domains/telegram/telegram-channels/telegram-post-media-backfill.service.ts:71`
- `apps/api/src/domains/telegram/telegram-channels/telegram-post-metrics.service.ts:489`
- `apps/api/src/domains/telegram/telegram-channels/telegram-post-metrics.service.ts:491`
- `apps/api/src/domains/telegram/telegram-channels/telegram-post-performance-cross-promotion.ts:17`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-automatic.ts:76`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-claim.ts:28`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-claim.ts:32`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-claim.ts:62`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-claim.ts:66`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-claim.ts:94`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-claim.ts:115`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-claim.ts:129`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-claim.ts:154`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-executor.service.ts:125`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-executor.service.ts:144`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-failure.ts:115`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-failure.ts:118`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-outbox.ts:79`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-outbox.ts:86`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-outbox.ts:111`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-outbox.ts:125`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-routing.ts:41`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-routing.ts:168`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis.service.ts:76`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis.service.ts:91`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-candidate.service.ts:307`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-history-job.service.ts:76`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-ingest-sources.ts:21`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-ingest.service.ts:167`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-ingest.service.ts:353`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-ingest.service.ts:398`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-ingest.service.ts:405`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-ingest.service.ts:431`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-ingest.service.ts:439`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-ingest.service.ts:476`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-material-candidate.ts:54`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-material-candidate.ts:217`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-media-pilot-candidate.ts:30`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-media-pilot.service.ts:231`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-media-pilot.service.ts:320`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-preparation-queue.service.ts:55`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-preparation-queue.service.ts:80`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-promotion-persistence.ts:26`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-promotion-persistence.ts:108`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-reconciliation.service.ts:42`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-retention.service.ts:15`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-retention.service.ts:21`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-retention.service.ts:27`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-retention.service.ts:34`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-source-metrics.ts:33`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-source-metrics.ts:163`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-ai-draft-retention.service.ts:14`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-batch-store.service.ts:472`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-chat-read-snapshot.ts:24`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-chat-receipts.service.ts:32`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-chat-store.service.ts:40`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-chat-store.service.ts:195`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-chat-store.service.ts:255`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-chat-store.service.ts:290`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-contact-deal-amounts.ts:63`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-contact-merge.service.ts:50`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-conversation-deletion.service.ts:237`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-conversation-deletion.service.ts:269`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-dialog-batch-writer.service.ts:85`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-dialog-batch-writer.service.ts:255`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-dialog-batch-writer.service.ts:291`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-dialog-batch-writer.service.ts:392`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-emoji-cache.service.ts:59`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-emoji-cache.service.ts:78`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-folder-peer-photos.ts:12`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-folder-refresh.service.ts:63`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-folder-sync.ts:58`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-folder-sync.ts:133`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-follow-up-notification-resolver.ts:47`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-follow-up-read.ts:101`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-follow-up-read.ts:109`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-history-deletion-filter.ts:13`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-inbox-facets.ts:16`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-inbox-folders.service.ts:59`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-inbox-read.service.ts:71`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-internal-notification-projector.service.ts:137`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-manual-send-compact.ts:14`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-manual-send-compact.ts:25`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-manual-send.service.ts:257`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-message-batch-writer.service.ts:308`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-message-batch-writer.service.ts:372`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-message-edits.ts:100`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-message-store.service.ts:40`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-notification-groups.ts:63`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-notification-recipient.service.ts:92`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-purchase-context-query.ts:54`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-purchase-context-query.ts:117`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-read.service.ts:382`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-sales-workflow.service.ts:147`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-sales-workflow.service.ts:160`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-tag-command.service.ts:115`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-tag-command.service.ts:148`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-telegram-schedule.ts:14`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-telegram-schedule.ts:27`
- `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-account-channel-import.ts:122`
- `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-account-channel-import.ts:193`
- `apps/api/src/domains/workspace/workspaces/workspaces.service.ts:277`
- `apps/api/src/maintenance/channel-avatar-emoji-inventory.ts:30`
- `apps/api/src/maintenance/channel-avatar-emoji-inventory.ts:44`
- `apps/api/src/maintenance/channel-avatar-emoji-inventory.ts:59`
- `apps/api/src/prisma/postgres-advisory-lock.ts:3`
- `apps/api/src/prisma/postgres-advisory-lock.ts:13`
- `apps/standalone/finance/api/src/billing/finance-billing.service.ts:69`
- `apps/standalone/finance/api/src/health/finance-health.controller.ts:21`

### HTML-вставки: найдено 13, проверено 4, с дефектами 4; непроверено 9

- `apps/web/src/app/layout.tsx:42`
- `apps/web/src/app/layout.tsx:43`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-chat-adapter.tsx:110`
- `apps/web/src/components/features/growth/ad-sales/crm/crm-compact-editor.tsx:73`
- `apps/web/src/components/features/telegram/telegram-bots/telegram-support-thread.tsx:50`
- `apps/web/src/components/features/telegram/telegram/editable-telegram-preview-text.tsx:239`
- `apps/web/src/components/features/telegram/telegram/telegram-post-preview-content.tsx:366`
- `apps/web/src/components/features/telegram/telegram/telegram-table-cell-editor.tsx:76`
- `apps/web/src/components/features/telegram/telegram/telegram-text-editor-format.ts:391`

### Логи и поля секретов: 98 файлов-кандидатов; полная проверка 0; дефекты в этом инвентаре не установлены

- `apps/api/src/common/observability/memory-monitor.service.ts`
- `apps/api/src/common/schema-bootstrap.service.ts`
- `apps/api/src/domains/growth/ad-campaigns/ad-campaign-admission-analytics.service.ts`
- `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-hold.service.ts`
- `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-lock.ts`
- `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plan-scheduling.service.ts`
- `apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-schedule-job.ts`
- `apps/api/src/domains/identity/auth/password-reset-email.service.ts`
- `apps/api/src/domains/identity/auth/password-reset.service.ts`
- `apps/api/src/domains/operations/application-logs/application-log-writer.service.ts`
- `apps/api/src/domains/operations/scheduled-tasks/scheduled-task-notifications.service.ts`
- `apps/api/src/domains/operations/scheduled-tasks/scheduled-task-runner.service.ts`
- `apps/api/src/domains/operations/scheduled-tasks/scheduled-tasks.service.ts`
- `apps/api/src/domains/operations/workspace-jobs/workspace-job-runner.service.ts`
- `apps/api/src/domains/operations/workspace-jobs/workspace-job-subject-summaries.ts`
- `apps/api/src/domains/operations/workspace-jobs/workspace-jobs.service.ts`
- `apps/api/src/domains/telegram/bot-billing/bot-billing-checkout.ts`
- `apps/api/src/domains/telegram/bot-billing/bot-billing-provider-settings.ts`
- `apps/api/src/domains/telegram/bot-billing/bot-billing.service.ts`
- `apps/api/src/domains/telegram/bot-billing/fixed-billing-catalog.ts`
- `apps/api/src/domains/telegram/bot-billing/stripe-billing.provider.ts`
- `apps/api/src/domains/telegram/bot-billing/stripe-webhook.service.ts`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-bot-deletion-preflight.service.ts`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-inventory-snapshots.ts`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-placement-deletion.ts`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-quoting-and-availability.ts`
- `apps/api/src/domains/telegram/telegram-ad-sales/telegram-ad-sales-sale-records.ts`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-delivery.service.ts`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-local-development.service.ts`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-profile.service.ts`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-runtime-refresh.service.ts`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-runtime-registry.service.ts`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-runtime-user-presentation.service.ts`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-runtime.service.ts`
- `apps/api/src/domains/telegram/telegram-bots/core/telegram-bot-webhook-dispatch.ts`
- `apps/api/src/domains/telegram/telegram-channels/channel-avatar-emoji-processor.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/channel-avatar-emoji-worker.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-access.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-historical-sync.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-import-preparation.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-import.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-insights.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channel-schema-compatibility.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-channels-support.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-link-registration.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-persistence.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-snapshot.store.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-invite-sync.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-delivery-dispatcher.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-publication.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-recovery-snapshot.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-managed-post-schedule-intent.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-overdue-post-alert.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-post-media-backfill.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-post-metrics.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-publisher-rights-precheck.service.ts`
- `apps/api/src/domains/telegram/telegram-channels/telegram-remote-scheduled-post-import.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-analysis-executor.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-history-worker.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/lead-discovery/lead-monitor.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-account-access.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-account-capabilities.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-account-session.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-conversation-attach.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-folder-refresh.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-initial-sync.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-reaction-assets.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-runtime-manager.service.ts`
- `apps/api/src/domains/telegram/telegram-crm/telegram-crm-runtime.policy.ts`
- `apps/api/src/domains/telegram/telegram-custom-emoji/telegram-custom-emoji.service.ts`
- `apps/api/src/domains/telegram/telegram-support/support-bots.service.ts`
- `apps/api/src/domains/telegram/telegram-sync/daily-analytics-sync.service.ts`
- `apps/api/src/domains/telegram/telegram-sync/telegram-invite-links-auto-sync.service.ts`
- `apps/api/src/domains/telegram/telegram-sync/telegram-workspace-sync-tasks.service.ts`
- `apps/api/src/domains/telegram/telegram-system-bot/scheduled-confirmation-claim.ts`
- `apps/api/src/domains/telegram/telegram-system-bot/telegram-system-bot-channel-access.service.ts`
- `apps/api/src/domains/telegram/telegram-system-bot/telegram-system-bot-handler.service.ts`
- `apps/api/src/domains/telegram/telegram-system-bot/telegram-system-bot-notifications.service.ts`
- `apps/api/src/domains/telegram/telegram-system-bot/telegram-system-bot-post-content.service.ts`
- `apps/api/src/domains/telegram/telegram-system-bot/telegram-system-bot-runtime.service.ts`
- `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-account-capability-refresh.service.ts`
- `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-account-channel-import.ts`
- `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-account-dialog-sync.ts`
- `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-account-login-finalizer.ts`
- `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-account-login-state.ts`
- `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-account-qr-login.service.ts`
- `apps/api/src/domains/telegram/telegram-user-accounts/telegram-user-accounts.service.ts`
- `apps/api/src/telegram/shared/bot/telegram-bot-interactive-reply.service.ts`
- `apps/api/src/telegram/shared/bot/telegram-custom-emoji-html-send.ts`
- `apps/api/src/telegram/shared/imports/telegram-source-access.service.ts`
- `apps/api/src/telegram/shared/mtproto/telegram-account-credentials.ts`
- `apps/api/src/telegram/shared/mtproto/telegram-mtproto-channel-history.ts`
- `apps/api/src/telegram/shared/mtproto/telegram-mtproto-channel-metadata.ts`
- `apps/api/src/telegram/shared/mtproto/telegram-mtproto-channel-resolution.ts`
- `apps/api/src/telegram/shared/mtproto/telegram-mtproto-credentials.ts`
- `apps/api/src/telegram/shared/mtproto/telegram-mtproto-session.factory.ts`
- `apps/api/src/telegram/shared/mtproto/telegram-mtproto.client.ts`
- `apps/standalone/finance/api/src/telegram/finance-telegram-runtime.service.ts`

## Приоритет исправлений

1. SECURITY-01: защитить обе ветви DOM и старые данные.
2. SECURITY-02: закрыть SSRF с обязательным publication gate.
3. SECURITY-03: ограничить попытки login.
4. SECURITY-04: реализовать отзыв сессии.
5. SECURITY-05: перенести bearer из localStorage в защищённую сессию.
6. SECURITY-06: проверять и нормализовать загружаемые изображения.
7. Завершить перечень непроверенных мест до общего заключения.

## Ничего не найдено в проверенных участках

- В рассмотренных точках записи bot token и MTProto session значения шифруются до записи в БД; остальные места не закрыты.
- Проверенные прямые проверки ролей для удаления workspace, назначения owner и управления MTProto обнаружены; альтернативные маршруты и гонки не закрыты.
- Единственный найденный импорт child_process в API использует `execFile` с фиксированной командой и созданными сервером путями.
- Groshly initData в рассмотренном обработчике проверяет срок и подпись; остальные свойства сессии не закрыты.

Пункты R264–R267 в `docs/agents/REFACTOR_PROGRAM.md` изучены; они не дублируют приведённые находки.

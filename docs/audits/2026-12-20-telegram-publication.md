# Аудит: telegram-publication (2026-12-20)

Область: Telegram и публикация (`apps/api/src/telegram/shared`,
`apps/api/src/domains/telegram/*`, ВП, реклама, CRM). Только чтение; код, прод
и секреты не трогались. Сверено с `docs/telegram/PUBLICATION_RELIABILITY.md`.
Код прочитан на `origin/main` `904af64af`.

Сокращения путей:

- `C/` = `apps/api/src/domains/telegram/telegram-channels/`
- `M/` = `apps/api/src/telegram/shared/mtproto/`
- `B/` = `apps/api/src/domains/telegram/telegram-bots/core/`
- `S/` = `apps/api/src/domains/operations/scheduled-tasks/`

Итог: 12 находок (critical 0, high 1, medium 6, low 5). Пути к двойной
отправке не найдено: журнал отправок и per-post claim держат это. Все находки
ядра про обратное: пост не выходит или остаётся в неверном статусе.

Пункты R264–R267 из `docs/agents/REFACTOR_PROGRAM.md` не дублируются: ни одна
находка их не касается.

## Находки

### telegram-publication-01: любой сбой немедленной MTProto-отправки становится UNKNOWN, выхода из UNKNOWN нет

- Серьёзность: **high**. Категория: correctness.
- Где:
  - `C/telegram-managed-post-send-journal.service.ts:473-486`: отказом считается
    только ошибка с `confirmedRejection`/`explicitRejected` и кодом 4xx, всё
    остальное `unknown()`.
  - Единственный источник этих флагов: `apps/api/src/telegram/shared/bot/telegram-bot-api.types.ts:11`
    и `telegram-bot-api.client.ts:491` (Bot API). В `M/` их нет.
  - `C/telegram-managed-post-publisher.service.ts:420-435`: вся MTProto-публикация
    (резолв канала, проверка прав, скачивание медиа, отправка) завёрнута в одну
    операцию журнала с ordinal 0.
  - `M/telegram-mtproto-publish-post.ts:85-86` (нет прав на публикацию),
    `:185-196` (скачивание медиа), `:198-200` (checkpoint): ошибки до первого
    сетевого вызова отправки.
  - `C/telegram-managed-post-send-journal.service.ts:227-245`: `begin` берёт
    только `READY`/`REJECTED`, для `UNKNOWN` бросает `AmbiguousManagedPostSendError`.
  - `C/telegram-managed-post-publication.service.ts:241-249` и `:349-356`: ручной
    повтор удаляет только `BLOCKED`/`SENDER_REFUSED`/`REJECTED`.
  - Других писателей `TelegramManagedPostSendOperation` нет (поиск по `apps/api/src`:
    журнал, `telegram-operator-send.service.ts`, два `deleteMany` выше).
    Operator-send берёт только `STARTED` с `relayStartedAt: null` (`:32`).
- Что не так: для MTProto определённый не-отправленный исход (нет прав, сессия
  отозвана, медиа не скачалось, FLOOD_WAIT, отмена до отправки) записывается как
  UNKNOWN. Документ требует UNKNOWN только для сети, 5xx и потерянных ответов,
  а определённые 4xx делает BLOCKED. Из UNKNOWN операцию не выводит ни
  диспетчер, ни ручная публикация, ни сверка: пост остаётся FAILED навсегда.
- Сценарий: рекламный или ВП-пост в `LOCAL` с MTProto-отправителем; у аккаунта
  сняли право публикации (или хранилище медиа один раз не ответило). Диспетчер
  получает ошибку до отправки, операция UNKNOWN. Права вернули: диспетчер каждые
  5 минут запускает сверку и не отправляет, «Опубликовать сейчас» отвечает
  «Telegram send outcome is unknown». Пост надо создавать заново.
- Исправление (≈150 строк + тесты, один PR): в `publishTelegramPost` отмечать
  момент первого вызова отправки; ошибки до него и RPC-отказы 400/403/420
  отдавать как `explicitRejected` с кодом (420 с `retryAfterSeconds` из
  `getTelegramFloodWaitSeconds`). Сеть, таймаут и обрыв после начала отправки
  остаются UNKNOWN.
- Риск для ads/ВП: затрагивает transport и журнал.
  **Требует PUBLICATION_RELIABILITY gate.**
- Тест: нужен (журнал: отказ до отправки = REJECTED/BLOCKED; обрыв после
  начала = UNKNOWN; повтор после отказа не дублирует).

### telegram-publication-02: PUBLISHING без claim не подбирается LOCAL-полосой

- Серьёзность: **medium**. Категория: correctness.
- Где:
  - `C/telegram-managed-post-delivery-dispatcher.service.ts:279-315`: в `catch`
    три запроса к БД до записи `FAILED`; `:331-336`: `finally` всегда снимает
    claim (`deliveryClaimOwner: null, deliveryClaimExpiresAt: null`).
  - `:109-113`: лог «durable claim will recover on expiry», хотя срок уже стёрт.
  - `C/telegram-managed-post-reconciliation.service.ts:213-215`: выборка берёт
    `PUBLISHING` только с `deliveryClaimExpiresAt: { lte: now }` (NULL не
    проходит); `:194-196`: `stalePublishingCutoff` вычислен и не используется.
  - `S/due-task-schedule.ts:243-251`: будильник берёт `PUBLISHING` только с
    `deliveryClaimExpiresAt: { not: null }`; `:8`: импорт
    `MANAGED_POST_LOCAL_PUBLISHING_STALE_MS` не используется.
- Что не так: если в `catch` падает `summarise`, чтение поста или запись
  `FAILED` (таймаут пула, обрыв соединения), а запрос в `finally` проходит,
  пост остаётся `PUBLISHING` с пустым claim. Его не видит ни выборка, ни
  будильник `telegram.managed_posts.publish_due`. Для ВП его вернёт полоса
  `mutual_promotion` (диспетчер принимает `deliveryClaimExpiresAt: null`,
  `:91`); обычный LOCAL-пост и рекламный пост с кнопками не вернёт никто.
- Сценарий: публикация рекламного LOCAL-поста падает на предполётной проверке
  во время короткого сбоя БД; через миллисекунды БД отвечает, `finally` снимает
  claim. Пост висит в «Публикуется», не отправлен, повтора нет.
- Исправление (≈40 строк + тест): в `finally` при несостоявшейся записи
  `FAILED` не обнулять срок, а ставить `deliveryClaimExpiresAt = now`; либо
  добавить в обе выборки `PUBLISHING` с пустым claim старше
  `MANAGED_POST_LOCAL_PUBLISHING_STALE_MS`.
- Риск для ads/ВП: затрагивает claims и due-предикаты.
  **Требует PUBLICATION_RELIABILITY gate.**
- Тест: нужен (сбой записи FAILED, затем следующий запуск подбирает пост).

### telegram-publication-03: запись FAILED без проверки владельца затирает PUBLISHED

- Серьёзность: **medium**. Категория: data-integrity.
- Где:
  - `C/telegram-managed-post-native-replacement.ts:264-286`: для обычного claim
    диспетчера и для ручного вызова условие проекции только
    `{ id, workspaceId, telegramChannelId }`; статус и владелец проверяются
    лишь для reschedule и `operator:`.
  - `C/telegram-managed-post-publisher.service.ts:607-622`: запись
    `status: 'FAILED', telegramRemoteStatus: UNKNOWN` с этим условием
    (без `scheduleAt` через `update`).
  - `:116-134`: ручная публикация не отклоняется, если пост `PUBLISHING` под
    живым claim диспетчера.
  - `C/telegram-managed-post-send-journal.service.ts:245`: второй вызов получает
    `AmbiguousManagedPostSendError`, пока операция первого `STARTED`.
- Что не так: второй параллельный вызов (ручная публикация во время работы
  диспетчера, двойной клик, повтор запроса фронтом) падает на журнале и пишет
  `FAILED` без условия. Если первый вызов успел записать `PUBLISHED`, пост
  становится `FAILED`, хотя сообщение в канале. Двойной отправки нет.
- Последствия: `scheduledAt` уже `null`, диспетчер пост не берёт (`:73`);
  автоудаление по `deleteAt` требует `PUBLISHED`
  (`C/telegram-managed-post-reconciliation.service.ts:151-153`), рекламный пост
  не удалится в срок; доставка ВП не подтверждается.
- Исправление (≈40 строк + тест): в записи сбоя добавить
  `status: { not: 'PUBLISHED' }`; ручную публикацию при чужом живом claim
  отклонять 409 до любых записей.
- Риск для ads/ВП: затрагивает проекцию под claim.
  **Требует PUBLICATION_RELIABILITY gate.**
- Тест: нужен (два параллельных вызова, итог PUBLISHED и одна отправка).

### telegram-publication-04: ScheduleAdmission не освобождается после определённого отказа

- Серьёзность: **medium**. Категория: correctness.
- Где:
  - `C/telegram-managed-post-publisher.service.ts:396-402`: допуск фиксируется
    отдельной транзакцией в `beforeSend`.
  - `:542-543`: освобождение только при успешной проекции; блок `catch`
    (`:568-631`) допуск не трогает.
  - `M/telegram-mtproto-publish-post.ts:199-200`: сразу после `beforeSend` идёт
    `checkpoint()`, он может бросить ошибку до любого вызова Telegram.
  - `C/telegram-managed-post-schedule-admission.ts:85-103`: первичный ключ
    допуска `postId`, повтор даёт `TELEGRAM_POST_SCHEDULE_IN_PROGRESS`.
  - `apps/api/prisma/schema.prisma:6488,6495`: `postId @id`, `onDelete: Restrict`.
  - Кода, снимающего оставшийся допуск, нет: `deleteMany` один
    (`schedule-admission.ts:143`), вызывается из трёх успешных путей.
- Что не так: документ оставляет допуск только при неясном исходе. Здесь он
  остаётся и при определённом отказе (срок вышел на `checkpoint`, Telegram
  ответил `SCHEDULE_TOO_MUCH`, `MEDIA_INVALID`, отмена). После этого любое
  планирование того же поста отклоняется, публикация «сейчас» допуск не снимает,
  а строку поста нельзя удалить из-за `Restrict`.
- Сценарий: в канале 100 запланированных сообщений; нативное планирование
  отклонено `SCHEDULE_TOO_MUCH`. Пользователь освобождает очередь и планирует
  снова: «An identical schedule request is in progress or needs reconciliation».
- Исправление (≈120 строк + тесты): снимать допуск при определённом не-отправленном
  исходе (та же классификация, что в 01); для неясного исхода дать владельцу
  действие «сверить очередь и снять допуск» через `getScheduledHistory`.
- Риск для ads/ВП: затрагивает ScheduleAdmission.
  **Требует PUBLICATION_RELIABILITY gate.**
- Тест: нужен (отказ до отправки освобождает, таймаут удерживает).

### telegram-publication-05: публикационные маршруты без права `posts.publish`/`posts.schedule`

- Серьёзность: **medium**. Категория: security.
- Где:
  - `C/telegram-post-batches.controller.ts:60-65` (`POST dispatch` требует
    `posts.create`) и `:121-127` (`POST :id/dispatch` требует `posts.editAny`);
    одиночная публикация требует `posts.publish`
    (`C/telegram-channels.controller.ts:305,317`).
  - `C/telegram-managed-post-recovery.controller.ts:40-52`:
    `reset-scheduled-to-drafts` без проверки; соседний `reschedule-all` требует
    `posts.schedule` (`:58`). Сервис проверяет только членство
    (`C/telegram-managed-post-scheduled-reset.service.ts:50-55`).
  - `C/telegram-production-recovery-transport.controller.ts:72-98`: сервис берёт
    рабочее пространство через `support.workspace` (только членство,
    `apps/api/src/common/workspace.service.ts:127-149`), тогда как `operator-send`
    требует роль владельца (`C/telegram-operator-send.service.ts:30`).
- Что не так: участник с запретом публикации публикует пакетом; участник без
  `posts.schedule` снимает нативные расписания канала (удалённая мутация в
  Telegram); любой участник читает через `recovery-transport` профиль
  MTProto-аккаунта, очередь и историю канала.
- Сценарий: роль с DENY на `posts.publish`, но с `posts.create`, вызывает
  `POST /telegram-post-batches/dispatch` и публикует в каналы пространства.
- Исправление (≈40 строк + тесты): `posts.publish` на оба dispatch,
  `posts.schedule` на `reset-scheduled-to-drafts`, роль владельца на
  `recovery-transport`.
- Риск для ads/ВП: только HTTP-вход, claims и транспорт не затронуты. Gate не
  нужен; прогнать тесты пакетов.
- Тест: нужен (403 для роли без права на каждом маршруте).

### telegram-publication-06: упавшее обновление бота не обрабатывается повторно

- Серьёзность: **medium**. Категория: correctness.
- Где:
  - `B/telegram-bot-webhook-dispatch.ts:89-104`: при ошибке обработчика запись
    `FAILED` и ответ 2xx `{ ok: false }`; `:140-141`: любая повторная доставка
    не в `PROCESSING` считается дубликатом; `:143-151`: свежий `PROCESSING`
    тоже дубликат с ответом 2xx (`:55`).
  - `apps/api/src/domains/telegram/telegram-system-bot/telegram-system-bot-runtime.service.ts:204-218`:
    `FAILED` и исключение (5xx); `:174`: повтор от Telegram по `FAILED`
    возвращает `DUPLICATE`.
  - Повторного запуска `FAILED` в коде нет (поиск: только запись статуса и
    очистка истории в `operational-history-retention.service.ts:34`).
- Что не так: разовая ошибка обработчика (сбой БД) теряет обновление навсегда.
  При падении процесса посреди обработки повтор от Telegram приходит раньше
  пятиминутного окна, получает 2xx, и Telegram больше не повторяет: ветка
  переприсвоения после 5 минут практически недостижима.
- Сценарий: `chat_join_request` или сообщение со ссылкой привязки приходит во
  время короткого сбоя БД; заявка не учтена, привязка не создана, повтора нет.
- Исправление (≈80 строк + тесты): при ошибке отвечать 5xx и разрешать
  ограниченное число повторов `FAILED` (например, до 3); на свежий `PROCESSING`
  отвечать 5xx, чтобы Telegram повторил позже. Перед этим проверить
  идемпотентность обработчиков.
- Риск для ads/ВП: публикационное ядро не затронуто; косвенно учёт заявок по
  рекламе.
- Тест: нужен (ошибка, повтор, одна успешная обработка).

### telegram-publication-07: неясный LOCAL-пост проверяется каждые 5 минут без конца

- Серьёзность: **medium**. Категория: performance.
- Где: `C/telegram-managed-post-delivery-dispatcher.service.ts:171-194`
  (при UNKNOWN явная сверка с чтением истории через MTProto), `:295-301`
  (следующая попытка всегда через 5 минут);
  `C/telegram-managed-post-reconciliation.service.ts:202-205` (выборка `FAILED`
  без ограничения возраста); ограничение есть только для ВП
  (`C/managed-post-delivery-eligibility.ts`, срок папки).
- Что не так: пост с неразрешимой операцией UNKNOWN (см. 01, а также канал
  только с ботом, где историю прочитать нечем) даёт 288 запусков в сутки:
  claim, статус `PUBLISHING`, подключение MTProto и чтение истории, снова
  `FAILED`. Счётчик попыток растёт, статус в интерфейсе мигает. Это расход
  MTProto-бюджета аккаунта и противоречит `docs/runtime-cost-efficiency.md`.
  При 25 и более таких постах они занимают всю пачку (`take: 25`, `:220`),
  свежие посты уходят следующим запуском.
- Исправление (≈40 строк + тест): после N попыток растягивать интервал до часов
  и прекращать автоматические проверки через 24 часа, оставляя сбой видимым.
- Риск для ads/ВП: затрагивает расписание повторов.
  **Требует PUBLICATION_RELIABILITY gate.**
- Тест: нужен (интервалы и остановка по горизонту).

### telegram-publication-08: срок claim равен дедлайну отправки, запаса нет

- Серьёзность: **low**. Категория: correctness.
- Где: `C/telegram-managed-post-delivery-dispatcher.service.ts:19` (30 с),
  `:67` и `:99` (срок считается от `now` до записи в БД), `:268-275` (таймер
  30 с стартует после записи).
- Что не так: claim истекает раньше, чем срабатывает отмена, на время записи
  claim (до 5 с по допуску). В этом окне другой запуск может забрать пост;
  журнал не даст отправить дважды, но второй запуск увидит `STARTED`, запишет
  `FAILED` и отправит владельцу ложное уведомление UNKNOWN.
- Исправление (≈5 строк + тест): срок claim = дедлайн + 10 с.
- Риск для ads/ВП: затрагивает claims.
  **Требует PUBLICATION_RELIABILITY gate.**
- Тест: нужен.

### telegram-publication-09: планирование меняет состояние до проверки

- Серьёзность: **low**. Категория: correctness.
- Где: `C/telegram-managed-post-publication.service.ts:345-348` (запись
  `publicationSlotId`), `:349-356` (удаление отклонённых операций журнала) идут
  до проверок внутри `publishManagedPost`; `:328-343`: проверка занятости слота
  не атомарна.
- Что не так: документ обещает сброс отклонённых операций после проверки.
  При отказе планирования слот остаётся записан на пост, а пауза 429
  (`REJECTED` с `retryAt`) уже стёрта. Два одновременных запроса могут занять
  один слот разными постами.
- Исправление (≈30 строк + тест): перенести обе записи в транзакцию успешного
  планирования; занятость слота проверять в ней же.
- Риск для ads/ВП: затрагивает сброс журнала.
  **Требует PUBLICATION_RELIABILITY gate.**
- Тест: нужен.

### telegram-publication-10: проверка дублей не видит FAILED-посты с ожидающим повтором

- Серьёзность: **low**. Категория: data-integrity.
- Где: `C/telegram-managed-post-schedule-admission.ts:122-135`: сравнение только
  со статусами `SCHEDULED` и `PUBLISHING`.
- Что не так: LOCAL-пост в `FAILED` с `deliveryNextAttemptAt` ещё выйдет, но
  одинаковый пост на ту же секунду и канал допускается.
- Сценарий: пост A получил 429 и ждёт повтора; пользователь планирует копию B
  на то же время; выходят оба.
- Исправление (≈10 строк + тест): учитывать `FAILED` с непустым
  `deliveryNextAttemptAt`.
- Риск для ads/ВП: затрагивает ScheduleAdmission.
  **Требует PUBLICATION_RELIABILITY gate.**
- Тест: нужен.

### telegram-publication-11: лимит передач CRM общий на весь процесс

- Серьёзность: **low**. Категория: performance.
- Где: `M/telegram-crm-chat-actions.ts:28-29` (статические счётчики),
  `:250` и `:333` (не больше двух передач и двух видео на процесс).
- Что не так: две медленные загрузки одного рабочего пространства дают
  `CHAT_TRANSFER_BUSY` всем остальным.
- Исправление (≈30 строк + тест): счётчик по аккаунту плюс общий потолок выше.
- Риск для ads/ВП: нет.
- Тест: нужен.

### telegram-publication-12: мёртвый код порога «зависшей публикации»

- Серьёзность: **low**. Категория: dead-code.
- Где: `C/telegram-managed-post-reconciliation.service.ts:194-196`
  (`stalePublishingCutoff` не используется), `S/due-task-schedule.ts:8`
  (неиспользуемый импорт `MANAGED_POST_LOCAL_PUBLISHING_STALE_MS`).
- Что не так: остаток прежнего восстановления по возрасту; создаёт впечатление,
  что зависший `PUBLISHING` подбирается (см. 02).
- Исправление: закрыть вместе с 02 (использовать порог или удалить).
- Риск для ads/ВП: нет. Тест: не нужен.

## Гипотезы (не доказано чтением)

- **H1. Библиотечный сон на FLOOD_WAIT.** `M/telegram-mtproto-session.factory.ts:80-88`
  не задаёт `floodSleepThreshold` и `requestRetries`. Если у `teleproto@1.228.5`
  умолчания как у GramJS (сон до 60 с, 5 повторов), FLOOD_WAIT до 60 с при
  публикации съест 30-секундный дедлайн диспетчера и закончится UNKNOWN (см. 01).
  `node_modules` в рабочей копии не установлены, умолчания не проверены.
- **H2. Потеря `successful_payment`.** Тип объявлен в
  `B/telegram-bot-update.types.ts:41`; если обработчик оплаты падает разово, по
  06 оплата не будет зачтена. Обработчики биллинга не читались.
- **H3. Осиротевшая часть нативного расписания.** При нативном планировании
  поста из нескольких частей (`M/telegram-mtproto-publish-post.ts:246-250`)
  отказ второй части оставляет первую в очереди Telegram без сохранённых ID.
  Документ относит это к неясным исходам; подбирает ли её сверка, не проверено.
- **H4. Права в ВП и рекламе.** В контроллерах
  `cross-promotion-plans` (24 маршрута), `mutual-promotion-folders` (16) и
  `telegram-ad-sales-placement` (20) проверок прав нет, они частично в сервисах
  (1, 2 и 9 файлов с проверками). По маршрутам не сверено.

## Топ-10 исправлений в порядке выполнения

1. **05**: права на dispatch пакетов, `reset-scheduled-to-drafts`,
   `recovery-transport`. Малый PR, ядро не трогает.
2. **02** (+12): подбор `PUBLISHING` без claim. Малый PR, gate.
3. **03**: условие `status ≠ PUBLISHED` в записи сбоя и 409 при чужом claim. Gate.
4. **01**: классификация определённых отказов MTProto. Главная польза, gate.
5. **04**: освобождение ScheduleAdmission при определённом отказе (после 01,
   общая классификация). Gate.
6. **06**: повтор упавших обновлений бота.
7. **07**: горизонт и интервалы проверок UNKNOWN. Gate.
8. **08**: запас срока claim. Gate.
9. **10**: дубли с FAILED-постами. Gate.
10. **09**: порядок записей при планировании. Gate. Затем **11**.

Перед 01 проверить H1: от умолчаний библиотеки зависит, какие FLOOD_WAIT
доходят до кода.

## Ничего не найдено (проверенные классы)

- **Двойная отправка.** `begin` переводит операцию в `STARTED` условной записью
  (`send-journal.service.ts:227-245`); подтверждённая часть не отправляется
  повторно при смене отправителя (`:175-176`); смена отправителя идёт под
  блокировкой строки поста и живым claim (`:108-134`).
- **Допуск диспетчера.** Предел 5 с, поздний результат claim не запускает
  отправку (`delivery-dispatcher.service.ts:35-52`, `:103-106`).
- **429 в Bot API.** `retry_after` сохраняется с потолком 24 ч
  (`send-journal.service.ts:279-297`); резервный бот только при условиях плана
  5.5 и один раз на claim (`telegram-rate-limit-failover.ts`,
  `delivery-dispatcher.service.ts:118-160`, `:235-245`).
- **Классификация Bot API.** Таймаут 15/20 с, не-JSON ответ и 5xx дают UNKNOWN
  (`telegram-bot-api.client.ts:427-457`, `:481-496`).
- **Секрет вебхуков.** Сравнение в постоянном времени у ботов рабочих
  пространств (`B/telegram-bot-webhook-dispatch.ts:155-200`, включая ожидающий
  секрет при ротации), системного бота
  (`telegram-system-bot-config.service.ts:108-117`), бота поддержки
  (`support-bots.service.ts:116-127`) и локального управления
  (`B/telegram-bot-local-development.service.ts:356-369`).
- **Stripe.** Подпись проверяется по сырому телу
  (`bot-billing/stripe-webhook.service.ts:61-93`).
- **Адрес вебхука.** Только HTTPS, в проде запрет localhost и туннелей
  (`B/telegram-bot-webhook-url.ts`).
- **CRM: удаление и чтение.** Каждое сообщение перед удалением сверяется с
  собеседником (`M/telegram-crm-chat-actions.ts:44-61`, `:134-151`); удаление
  истории с фиксированной границей, квитанцией и контрольными точками
  (`telegram-crm/telegram-crm-conversation-deletion.service.ts:51-180`);
  пересылка и медиа с `randomId` из запроса.
- **Учётные данные MTProto.** Одна граница расшифровки, без логов
  (`M/telegram-account-credentials.ts`); управление аккаунтами под guard с
  `mtproto.manageAny`/`manageOwn` (`telegram-user-accounts.guard.ts`).
- **Operator-send.** Роль владельца, совпадение claim, ревизии поста и хэша
  содержимого (`C/telegram-operator-send.service.ts:30-50`).
- **Пул сессий MTProto.** Закрытие с ограничением ожидания 5 с, ключ
  освобождается только после физического закрытия
  (`M/telegram-mtproto-session-pool.ts:82-118`). Прочитана только эта часть.

Не покрыто (бюджет чтения): импорт и единый импорт постов, внутренности сверки
идентичности (`telegram-managed-post-history.service.ts`), перенос расписания
(`telegram-managed-post-schedule-intent.service.ts`, `-move.service.ts`),
жизненный цикл рекламы и отложенные удаления, инвайт-ссылки и заявки,
MTProto-бюджет лидогенерации, предварительная проверка прав ботов
(`telegram-channel-publication-check-due.service.ts`), биллинг ботов.

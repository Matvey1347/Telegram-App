# №03G-A — устойчивый приём массовой постановки

Начальная контрольная точка `913c382d` (№03F). Это локальный срез R-03-051, а не завершение №03 или массовой публикации целиком. REL-011 остаётся отдельным release candidate PR №11.

## Реализация

Существующий endpoint и короткие операции draft editing сохранены. Новый `POST /telegram-post-batches/dispatch-operations` возвращает `202` с `id`, `clientCommandId`, `batchId`, `queuedDeliveries`, `acceptedAt` только после одной транзакции, фиксирующей batch, логические посты, управляемые посты, ревизии, deliveries и receipt. Повтор прежнего UUID и того же нормализованного манифеста возвращает ту же квитанцию, включая после удаления batch. Изменённое тело конфликтует. История `GET /dispatch-operations` и `GET /dispatch-operations/:id` ограничена текущим workspace и автором команды. Используется существующий materializer, а не второй набор delivery rules.

Capability preflight выполняется до транзакции. Внутри детерминированно блокируются точные активные каналы, заново читаются группы и проверяется право приёма. Сохраняются точные UTC-моменты каждой публикации и per-channel overrides; `PUBLISH_NOW` получает момент приёма по PostgreSQL. Перед записью receipt после materialization проверяется, что ни один явный `SCHEDULE` не успел истечь. При конфликтующем канале, прошедшем сроке или любой ошибке materialization весь пакет откатывается.

На новой ручке установлен 64 MiB логический предел expanded write workload (нормализованный payload, две копии контента на delivery, metadata; overrides учитываются один раз на логический пост). Он не касается уже принятой команды или legacy endpoint и позволяет обычный 100×50 пакет; исключительно тяжёлый payload предлагается разбить. Exact replay проверяется до preflight и не повторяет Telegram source reads.

Web использует UUID существующего local draft как ключ команды и scoped HTTP identity. Перед отправкой canonical draft hook проверяет её сохранение; при невозможности durable retry identity запрос не отправляется. После потерянного ответа тот же UUID сохраняется через reload, восстановление квитанции возможно из истории. Новое тело после неопределённого ответа не получает новый ключ автоматически. Отдельно сохранён изменённый после попытки draft: свежий `202` может удалить только совпадающий фактически отправленный payload; history recovery удаляет только неизменившийся attempted draft. Условное удаление заново читает запись из storage и не стирает более новый черновик другого tab. Browser draft picker остаётся каноническим.

## Проверка

- Изолированная PostgreSQL 17, migration `20261206160000` применена после 150000; Prisma Client сгенерирован. 31 passing tests / 3 backend suites после Turing fixes. Конкурентный same-key replay, эквивалентные UTC timestamps, чужой actor/workspace, сохранность receipt после удаления, реальный Nest `202`/no-store, rollback после materialization, concurrent archive, reversed-order overlapping channel sets и уникальные позиции групп. Реальный пакет 100×50 с 5000 managed posts, revisions и deliveries, 100 capability reads, replay без дополнительных reads. Проверен oversized fanout до внешних reads и elapsed schedule после materialization.
- Turing read-only review подтвердил основную атомарность, совместимость и scope; замечания по блокировке каналов, final clock, byte-work bound и удалению изменённого client draft устранены с регрессиями. Никакого production утверждения.
- Mobile Chromium 390×844 с контролируемой HTTP-границей (до дополнительного P2 теста сохранения изменённого draft): 503 → reload → тот же UUID и два точных per-channel slots → 202; committed lost 202 → edit → 409 с тем же UUID → receipt history/accepted batch; по два POST, один detail, без дополнительной отправки. Scoped history пустая при смене actor в том же workspace, опрос не добавлен. После review добавлены focused component/hook tests для сохранения изменённого черновика и cross-tab storage. Временный Next и Chromium остановлены.

## Стоимость

Новая команда добавляет одну receipt запись и ограниченную локальную транзакцию существующей materialization, batch writes идут chunks. Повтор — scoped indexed read и ноль new effects. Нет нового процесса, cron, idle polling, отдельной таблицы stage с копией контента или нового Telegram RPC. На 100×50 верхняя граница логической работы 64 MiB, предел 5000 deliveries, 100 capability reads; actual CPU/RAM/network Neon/Railway в production ещё не измерены. Receipt сохраняется до удаления workspace ради идемпотентности. История читается только при открытии; нет interval polling.

Следующий срез №03G-B — доказать fencing actual publication/delete effects, per-delivery lease, journal replay и независимую publication lane. Legacy API не следует считать новым идемпотентным интерфейсом; release должен включить новый web после проверки API и ограниченной rolling topology. Полный №03 и live QA открыты.

Повторные frontend gates после исправления P2: полный Vitest — 476 suites / **2399 passing tests**; typecheck, i18n, Next production build и ESLint изменённых web files прошли. Дополнительные два focused suite (26 тестов) подтвердили сохранение изменённого draft после receipt и условное удаление с учётом cross-tab edit. Независимый повторный full-slice review после этих исправлений и API-wide integration gate объединяются с №03G-B; не заявляется production-ready статус.

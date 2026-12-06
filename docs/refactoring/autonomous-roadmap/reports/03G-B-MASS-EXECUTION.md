# №03G-B — исполнение массовых публикаций

Основание: `2a9bc38f` / квитанция №03G-A; исходный этап №03F `22a7305c`. Локальная верификация R-03-051, не закрытие всей №03. REL-011 в PR №11 не изменялся.

## Реализация и границы

- Lane `telegram.post_batches.publish_due` отдельно от `telegram.post_batches.lifecycle`: удаление и terminal repair не держат публикацию. Wake обеих задач через существующий scheduler; без нового сервиса и idle heartbeat.
- Claim конкретной delivery атомарно выдаёт уникальный token и DB-clock lease (60 секунд для публикации, 5 минут для удаления). Справедливый выбор due rows по каналам, до пяти параллельных исполнений, admission window 5 секунд, bounded publication 30 секунд. Результат учитывает реально зафиксированные deliveries, а не число выданных claims.
- При actual send проверяется действующая delivery lease, закреплённый managed post, immutable источник и durable per-post journal. Проверки непосредственно перед MTProto invoke (после подготовки/upload), Bot API и markup. Просроченный исполнитель не может начать новый удалённый эффект или обновить результат последующего владельца. Уже начатому remote call не приписывается ложная отмена.
- ACK со всеми точными message IDs восстанавливает projection, включая уже PUBLISHED managed post; STARTED/UNKNOWN и исторические marker без достаточного журнала требуют сверки без blind resend. BLOCKED и REJECTED с retryAt сохраняются. Wrapped/timeout ошибки перечитывают журнал; исчерпание обычного attempt budget не делает неопределённую публикацию terminal и не уничтожает 429 backoff. Повтор verify-only ограничен backoff от пяти минут до шести часов.
- Удаление также проверяет claims именно тех managed posts, которые участвуют в конкретном remote effect, и CAS фиксирует доказанные результаты. Уже действующее отправление не освобождается просто из-за истечения ожидания.
- No additional schema in B; предыдущая additive migration 160000 должна быть применена до нового web/API. Старый бинарник не получает новые гарантии автоматически. Перед rollout — согласованное drain старых sender replicas, проверка отсутствия старых remote calls и старых claim holders, запуск одной новой версии, затем восстановление topology. Реальный Railway teardown, hosted CI, live Telegram и production telemetry НЕ проверены.

## Проверка

- Turing независимый review обнаружил P1: generic timeout/HTTP failure на пятой попытке мог сделать UNKNOWN/ACKED/REJECTED terminal. После journal-aware classification, сохранения retryAt и attempt budget, unit matrix и real PostgreSQL regressions проведён повторный review: PASS, новых конкретных P0/P1 в локальном срезе не обнаружено.
- PostgreSQL 17 publication regression gate: **161 suites, 1318 passing, 2 skipped**. Реальные конкурирующие claims, stale owner, network boundary, late ACK после пятой попытки, successor с тем же журналом без второго send, 429 и точный CAS удаления. Отдельный финальный fence suite: 5/5.
- Full API: **686 suites, 4932 passing, 177 opt-in skipped**. Полный web №03G-A: **2399 passing**, production build/typecheck, i18n и focused P2 draft tests. B не меняет web contract.
- API typecheck, production packaging (временный локальный 8 GiB checker heap без изменения конфигурации проекта), changed-line ESLint (legacy findings не расширены), strict architecture (2638 production TS/TSX), diff check и Graphify update: PASS.

## Runtime/cost

Нет нового cron, heartbeat, постоянного polling или idle writes. При пустых очередях existing due-driven scheduler не выполняет новые remote reads. Due work ограничен индексируемыми выборками и concurrency=5, claim проверяется только при фактических эффектах. Для 100 каналов и 50 постов — 5000 deliveries, до пяти одновременных отправлений, по одному claim и журналу фактической попытки на delivery; no per-channel process. Неопределённые outcomes имеют долговременный verify-only backoff, receipt и журнал сохраняются для предотвращения duplicate; не удалять неопределённые записи по возрасту. Production Neon/Railway CPU/RAM/network и sleep baseline требуют отдельного наблюдения после разрешённого rollout.

## Следующее

№03H-A — ручная синхронизация/аналитика: сначала доказать fencing и freshness отдельных наблюдений public info и broadcast stats, затем durable admission/worker с frozen target set. Остальные sync sections нельзя объявить replay-safe до проверки их записей, особенно managed posts и invite metrics. №03 остаётся IMPLEMENTING. Следующие этапы №03.1–№17 не начаты.

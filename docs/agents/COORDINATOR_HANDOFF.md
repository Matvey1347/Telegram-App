> Как обновлять: координатор, когда контекст стал большим (после `/compact` или ~100k токенов), переписывает
> этот файл по скиллу `handoff`, создаёт нового координатора (`t3_thread_launch`, закрепляет его, откреп­ляет и
> архивирует себя). Новый тред читает только этот файл, `AGENTS.md` и `tasks/`. Владелец (2026-12-16): координатора
> пересоздавать всегда, когда он становится большим. Выше 100k `delegate.mjs run --tier standard|complex` из этого
> треда отказывает (код 77), пока работа не перенесена в новый.

# Передача координатору (2026-12-17 ~08:45 UTC)

Каждое утверждение ниже было верным на момент записи. Перед действием проверь состояние (ветки, PR, лимиты, Neon `select now()`).

Ты главный координатор разработки Nexeloq и Groshly (проект T3 `f4c3cccd-2e33-4f32-9d94-b3a3b71bc7d1`, репозиторий
`Matvey1347/Telegram-App`, логин владельца писать строго `Matvey1347`). Владелец пишет по-русски; отчёт владельцу одним
коротким блоком по-русски с префиксом «Отчёт владельцу:». Владелец сам не мержит и не принимает: мержишь ты (вне окон
публикаций), проверяют агенты. Прочитай `AGENTS.md`, `docs/agents/MULTI_AGENT.md`, `docs/agents/OWNER_WISHES.md`.

## Жёсткие правила владельца
- **Тесты:** Nexeloq только в workspace `Test` (`97fe8181-8922-4706-9325-9cc98af24b62`), приватные каналы «Test Hi Bot»
  (4 подп.) и «Test 2» (5 подп.), уникальный маркер, созданное удалять через приложение. Рабочий workspace «Business»
  (`cmptsyujx0001flritxdrq84b`) не трогать и не удалять. **Groshly** только на тестовом админе tgmanage770, никогда на
  личном профиле владельца (`cmvdta9p60004hirif3yl87pk`). Вход в Groshly идёт по коду из Telegram-бота: без владельца не войти.
- **Окна публикаций:** слоты UTC :10 в 07, 08, 10, 11, 15, 16, 18; не мержить за ±30 минут. Время только Neon
  (`select now()`, проект `green-math-00334355`, параметр `project_id`).
- Удаления в прод-БД только с явного разрешения владельца. Перенос настроек канала (задача 190) на прод только по слову
  владельца «закинь на прод». Секреты не печатать.
- Один баг = одна задача = одна ветка от main = один PR; тест на каждый баг; ревью другим провайдером (≤2 раунда).
- Локально изменения видны сразу, на прод идут автоматически; критичное (публикации, деньги, миграции данных,
  инфраструктура) принимается на проде.
- Не использовать AskUserQuestion для фактов (даёт мусор): проверяй сам или делегируй.

## Модели и лимиты (владелец 16.12)
- Скорость разработки важнее экономии Claude: смешивать Claude и Codex. Claude недельный ~31% использовано.
- **Codex Pro (личный, `codex_c9c70ba7-…`, gpt-6.1-terra / gpt-6.3-astra) осталось ~18% недельного, сброс ~19.12 07:15
  UTC. Резерв 12% (`minFreeWeeklyPct` в `~/.config/nexeloq-agents/config.json`; владелец просил 10-15%).** `codex_2`
  (Богдан), `codex_4` (Дмитрий) не используются (`codexPlusOpen=false`). Живое чтение лимита: `codexQuotaBindings`
  в config + `codex-quota-read.mjs`.
- **Пробный gpt-6.3-astra:** владелец хочет проверить мощь и цену на нескольких задачах, аккуратно с лимитом. Реализует
  задача 243 (config `astraTrial`). Пока она не влита, запускать Astra руками не надо.
- Fable/Opus редко, Sol последний запасной. Ревью Codex↔Claude перекрёстное.

## Как устроена работа
- Очередь `tasks/*.md`, таблица `node tools/agents/progress.mjs roadmap` (`--check`). Исполнителей и проверяющих
  запускает диспетчер: LaunchAgent `com.nexeloq.dispatch` (`tools/agents/dispatch.mjs --watch`, тик ~5 мин, код берёт из
  `/Users/someoneinteresting/Documents/Telegram-App`; после мержа изменений диспетчера там `git pull --ff-only` и
  `launchctl kickstart -k gui/$(id -u)/com.nexeloq.dispatch`). Лимиты: total 16, verify 8, finish 5, 3 попытки на
  lane, после исчерпания повтор через 12 ч. Состояние `~/.config/nexeloq-agents/dispatch-state.json`, лог `dispatch.log`.
  Не запускать `node tools/agents/dispatch.mjs --help` (делает реальный тик).
- Проверяющие читают `~/.config/nexeloq-agents/preflight-channels.json` (строки каналов Test, **с числами подписчиков**:
  `currentSubscribersCount` 4 и 5; если там `null`, guard отклоняет каналы и все проверки зависают в `accepting`;
  обновлять SELECT из таблицы `TelegramChannel`).
- Страница прогресса: `progress.nexeloq.com` (Railway), LaunchAgent `com.nexeloq.progress-watch` раз в 300 с. Vercel убран
  (задача 241 сделана).
- Оптимизатор убран по решению владельца (LaunchAgent выгружен, plist в `~/.config/nexeloq-agents/disabled/`, тред
  заархивирован); код удаляет задача 242.
- Прод-здоровье: `https://api.nexeloq.com/api/health` (`version` = SHA деплоя).
- Локальный стек: `http://localhost:3310` и `http://localhost:4310/api`; команды из worktree с `node_modules`:
  `NEXELOQ_LOCAL_ENV_FILE=/Users/someoneinteresting/Documents/Telegram-App/.env pnpm dev:ai-posting:preview -- --status|--refresh`.
  Никогда `pnpm dev:stop`.
- Коммиты: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; PR-тело заканчивается
  `🤖 Generated with [Claude Code](https://claude.com/claude-code)`; каждый свой PR `link_pull_requests`.
  `pull_request_create` требует, чтобы ветка была выбрана в worktree; параметры `head`/`base`.
  Мерж `pull_request_merge` (`number`, `expectedHeadSha`, `method: squash`). CI-флаки: `ci_rerun` (не во время прогона).
  Postgres в CI берётся с `public.ecr.aws/docker/library/postgres:16` (Docker Hub давал 429).

## Что в работе (17.12 08:45 UTC)
- Влиты 17.12: #721 (242, оптимизатор убран), #722 (243, пробный Astra; `astraTrial` включён в `config.json`, диспетчер перезапущен), #744 (хотфикс теста `ads-workspace-delete`, права владельца в моке), #742 (задача 245: отчёт «Сверка публикаций» = сводка сверху + `blockquote expandable` с иконками внутри, откат при 400), #741 (задача 246: календарь, одна сделка одной плиткой), плюс статусные PR. Дальше проверяют диспетчерные проверяющие (приёмка 245 и 246: по первому реальному отчёту и по календарю владельца; тест-сообщение 1123 в «Group report» оставлено владельцу, удалить по его слову через Bot API deleteMessage).
- Открытые PR по сборкам модалок (218, 219, 220, 222, 224, 233, 236), 31, 37, 190, 16 идут сами (агенты мержат своё после ревью); смотри `pull_request_list` и красные `web-checks`: если красный один и тот же тест во многих PR, это поломка main (так было с `ads-workspace-delete`), запусти хотфикс.
- Groshly AI: подтверждения живым запросом всё ещё нет (последняя запись `FinanceAiUsage` от 16.12 была `FAILED`, ждём `SUCCEEDED`/`gpt-5.4-mini` после повтора сообщения владельцем).
- Остатки: приёмка 197/199/200/198/153/210; проверка набора эмодзи Groshly ботом; R201 (продажа рекламы 1,91 UAH на 2+ канала в Test, удалить созданное); R166/R152, R158, R191/193, 190 ждёт «закинь на прод»; старые R67, R132, R135, R7, R31, R44, R114, R119, R10, R33, V144; старые доки-PR #226-#295 разобрать (влить или закрыть).
- Задача 244 (повтор задачи 20: «Свои каналы» не требуют формат) в PR #740, CI был красный из-за поломки main; перепроверить.

## Инструменты и приёмы (проверено 17.12)
- **Neon:** `mcp__claude_ai_Neon__run_sql` с `project_id: green-math-00334355` (загрузи через ToolSearch `select:mcp__claude_ai_Neon__run_sql`). Время: `select now()`. Не использовать системные часы как окончательные.
- **Окна публикаций (UTC):** слоты :10 в 07, 08, 10, 11, 15, 16, 18, значит запретные интервалы 06:40-07:40, 07:40-08:40, 09:40-10:40, 10:40-11:40, 14:40-15:40, 15:40-16:40, 17:40-18:40. Окна 07:10 и 08:10 идут подряд (мержить можно только в 08:40-09:40). 17.12 в 08:03 я нарушил правило (#744 в окне 08:10, тест-only, деплой пришёл до слота, ущерба нет): считай запретные интервалы заранее и ставь `CronCreate` одноразово на 2 минуты после конца окна (cron в локальном времени, UTC+1).
- **Ревью:** новый ревьюер на каждый PR/раунд: `node tools/agents/delegate.mjs run --tier review --author <провайдер автора: claude|codex> --branch rev<N>-<ts> --title "Review PR #N" --task-file <бриф>`, бриф в `~/.config/nexeloq-agents/briefs/`, ответ approve или блокеры, ≤2 раунда. Автора смотри в `t3_thread_read` (`providerInstanceId`). После approve PR на `watch_pull_request until=merged`.
- **Запуск задачи вручную** (если диспетчер долго не доходит): бриф в `~/.config/nexeloq-agents/briefs/`, `delegate.mjs run --tier standard --kind backend|ui|tests --branch r<N>-build-<ts> --title "R<N> · ..." --task-file <бриф>`; название с `R<N>` защищает от двойного запуска диспетчером. Исполнитель в PR сам создаёт `tasks/<N>-*.md` (origin: owner|coordinator|agent), следующий свободный id смотри `ls tasks`.
- **Тест-сообщение в группу владельца** (только по явному разрешению владельца, одно): чат группы = `Workspace.telegramNotificationChatId` рабочей области Business, бот = `TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN` из `/Users/someoneinteresting/Documents/Telegram-App/.env` (читать внутри скрипта, не печатать). Агенты-исполнители доступа к Neon и токену не имеют.
- **Диспетчер:** тик может идти 15-40 минут (последовательные запуски), это не зависание; не перезапускай `launchctl kickstart -k`, пока у `pgrep -P <pid>` есть дочерние процессы (иначе запуски оборвутся). После мержа правок диспетчера: `git pull --ff-only` в `/Users/someoneinteresting/Documents/Telegram-App` и kickstart в простое.
- Лимит Codex Pro: резерв 12%; `astraTrial` (3 старта/сутки, порог свободного лимита 15%) включён в `~/.config/nexeloq-agents/config.json` (бэкап `config.json.bak-r-astra`). Живое чтение лимита я не делал: проверь через `codexQuotaBindings`/`codex-quota-read.mjs` и отчёт по моделям.
- Закрытие завершённых тредов (рутина): `t3_thread_list` отдаёт ~50-60 КБ; сохрани в файл и разбирай `jq` (`select(.openPullRequestCount==0)`), потом `t3_thread_organize settle` по каждому.

## Ждут владельца
- Полное удаление `Promo.defaultInviteLinkId` и `{{invite_link}}` требует миграции данных у 34 из 42 промо.
- Read-only роль Neon для локальной копии прода.
- Вручную удалить сообщение ID 86 в канале «Test 2» (остаток V168).
- Выбор концовки для «Улюблені листівки».

## Рутина (cron, session-only: создай через CronCreate на :17 каждого часа)
1. `t3_thread_list` (statuses completed, settled false) и `t3_thread_organize settle` каждого, кроме себя и тредов с
   открытым PR (ответ превышает лимит: сохраняется в файл, разбирай `jq`).
2. Neon `select now()`, окно публикаций.
3. Вне окна влить зелёные PR (не критичные, после ревью другого провайдера).
4. Одна строка отчёта владельцу.

## Suggested skills
`handoff` (при следующей передаче), `code-review` (ревью), `tdd`. Остальное см. `.claude/skills/README.md`.

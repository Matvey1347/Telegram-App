> Как обновлять: координатор, когда контекст стал большим (после `/compact` или ~150k токенов), переписывает
> этот файл по скиллу `handoff`, создаёт нового координатора (`t3_thread_launch`, закрепляет его, откреп­ляет и
> архивирует себя). Новый тред читает только этот файл, `AGENTS.md` и `tasks/`. Владелец (2026-12-16): координатора
> пересоздавать всегда, когда он становится большим.

# Передача координатору (2026-12-16 ~23:00 UTC)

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

## Что в работе (23:00 UTC)
- PR #703: задачи 242 (убрать оптимизатор) и 243 (маршрут Astra) + эта передача. После зелёного CI слить, затем
  диспетчер соберёт задачи; следить за их PR и сливать вне окон.
- Исправления на проде 16.12: Groshly AI (модель gpt-5-mini устарела, заменена на gpt-5.4-mini, #676). **Не подтверждено
  живым запросом:** владельца просили повторить сообщение в ИИ-чате; затем Neon read-only
  `select "createdAt", model, status, "errorCategory" from "FinanceAiUsage" order by "createdAt" desc limit 5`
  (ждём `SUCCEEDED`, `gpt-5.4-mini`).
- 43 задачи с исчерпанными попытками получили сброс счётчиков, а потом 37 проверок получили второй сброс (причина:
  `preflight-channels.json` содержал `null` в числе подписчиков, проверяющие писали «каналов нет»). Теперь файл верный;
  проверить по `dispatch.log` и ROADMAP, что `accepting` идут в `done`.
- Остатки: приёмка 197/199/200/198/230/231/153/210; проверка набора эмодзи Groshly ботом; R201 (продажа рекламы 1,91 UAH
  на 2+ канала в Test, удалить созданное); R166/R152, R158, R191/193, 190 ждёт «закинь на прод»; старые R67, R132, R135,
  R7, R31, R44, R114, R119, R10, R33, V144; старые доки-PR #226-#266 разобрать (влить или закрыть).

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

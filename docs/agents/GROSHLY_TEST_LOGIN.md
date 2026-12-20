# Groshly: вход агента под тестовым админом

Verifier-агенты входят в прод Groshly (`https://groshly.nexeloq.com`) как
**@tgManage770** (тестовый админ), без кодов и участия владельца. Личный аккаунт
владельца, его браузерные профили и профиль T3 `default` не используются.

## Как это работает

1. Скрипт открывает `/login` в чистом временном профиле Chrome (Playwright,
   viewport 390 px) и ловит `POST /finance-bots/<botId>/auth/browser-challenge`;
   ответ содержит ссылку `t.me/<bot>?start=finlogin_<token>` (живёт 5 минут).
2. Под **Test Agent** (`.env.users`, читается внутри процесса) скрипт находит в
   CRM workspace `Test` чат подключённого MTProto @tgManage770 с ботом Groshly и
   отправляет `/start finlogin_<token>` штатным `POST
   /telegram-crm/conversations/:id/messages`.
3. Бот подтверждает вход, страница получает cookie; скрипт проверяет, что
   `telegramUser.username` профиля равен тестовому логину из `.env.users`
   (секция «test профиль»), иначе падает и ничего не сохраняет.
4. `storageState` пишется в `~/.config/nexeloq-agents/groshly-test-storage.json`
   (0600, вне репозитория). Вывод: `OK, залогинен как тестовый админ <имя>`.

## Использование

```sh
node tools/agents/groshly-test-login.mjs
```

В Playwright: `browser.newContext({ storageState: <путь выше> })` и дальше
открывать `https://groshly.nexeloq.com/`. Один вход занимает около 15 секунд.
Переменные (необязательные): `GROSHLY_URL`, `NEXELOQ_API_URL`, `ENV_USERS_FILE`,
`GROSHLY_STORAGE`. Нужен Google Chrome и `pnpm install` (зависимость
`playwright-core`).

## Протухшая сессия или ошибка

- Страница снова показывает вход или запросы дают 401: просто запустите скрипт
  ещё раз, он создаёт новую сессию.
- `CRM send is disabled for this account`: в workspace Test у аккаунта
  @tgManage770 выключена отправка. Включить один раз под Test Agent:
  `PATCH /telegram-crm/accounts/<accountId>/capabilities` с
  `{"crmSendEnabled":true}` (на проде включено 2026-12-21).
- `No Test workspace CRM chat ...`: аккаунт @tgManage770 не подключён или в CRM
  нет диалога с ботом Groshly; это блокер для координатора, не чините из БД.
- `Session is not the test admin`: остановитесь и сообщите координатору;
  сессия не сохраняется.

## Правила

Только тестовый админ; в личном Groshly владельца ничего не создавать. Данные,
созданные при проверках, помечать `ZZ-*`, записывать ID и удалять через
приложение. Секреты, токены ботов и MTProto-сессии из БД не доставать,
`initData` не подделывать. См. раздел Groshly в `ENGINEERING_RULES.md`.

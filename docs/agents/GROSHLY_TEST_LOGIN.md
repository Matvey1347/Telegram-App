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
4. `storageState` пишется атомарно (временный файл 0600, rename) в
   `~/.config/nexeloq-agents/groshly-test-storage.json`; путь внутри репозитория
   и symlink отклоняются. Вывод: `OK, залогинен как тестовый админ <имя>`.
5. Сообщение с токеном удаляется через CRM (`message-actions` DELETE с revoke) в
   `finally`, даже если закрытие браузера или отправка упали: удаление должно
   вернуть `CONFIRMED`; при неопределённой отправке чат сверяется и удаляется
   собственная команда по точному тексту. Любой сбой очистки даёт `WARNING` и
   код выхода 1.

Доверенные значения (тестовый username, workspace Test, бот `Groshly_bot` и его
Telegram id, origin сайта и API) зашиты в скрипте: `.env.users` не может
перенаправить вход. Команда уходит только в чат этого аккаунта с этим ботом,
проверка идёт до отправки. Ошибки выводятся только своими фиксированными
текстами, без тел ответов, токенов, паролей и cookie.

## Использование

```sh
node tools/agents/groshly-test-login.mjs
```

В Playwright: `browser.newContext({ storageState: <путь выше> })` и дальше
открывать `https://groshly.nexeloq.com/`. Один вход занимает около 15 секунд.
Переопределений через переменные окружения нет. Нужен Google Chrome; `playwright-core`
берётся из своего worktree или из основной папки.

## Вход в preview-браузер T3

Сохранённый `storageState` не подключается к preview. Вызови `preview_status`,
затем `preview_open` с `profileId: "incognito"`, `reuseExistingTab: false` и
`url: "https://groshly.nexeloq.com/login"`: её сессия может быть общей с
другими вкладками incognito. Если вместо формы открывается уже вошедший аккаунт,
проверь его последним выражением ниже: только `test admin verified` разрешает
продолжить. Если проверка не удалась, остановись; личный профиль владельца не
используй. Не снимай snapshot формы входа:
ссылка в ней содержит одноразовый токен.

Запусти `node tools/agents/groshly-test-login.mjs --preview-bridge` и оставь
команду работать. Она печатает локальный порт и путь к временному ключу (0600),
закрывается через две минуты и принимает один запрос только с этим ключом от
origin Groshly. В `preview_evaluate` запусти выражение ниже, заменив `PORT` на
напечатанный номер. Содержимое ключа не читай и не выводи; секреты остаются в
браузере и теле локального запроса, не в аргументах, URL или выводе.

```js
(() => {
  if (location.origin !== 'https://groshly.nexeloq.com' || location.pathname !== '/login') return 'wrong page';
  const link = document.querySelector('a.groshly-login-button');
  const paths = performance.getEntriesByType('resource').map(e => new URL(e.name))
    .filter(u => u.origin === location.origin && u.pathname.endsWith('/auth/session'));
  const challenge = link?.href.match(/^https:\/\/t\.me\/Groshly_bot\?start=finlogin_([\w-]+)$/i);
  if (!challenge || !paths.length) return 'challenge unavailable';
  sessionStorage.setItem('test-admin-session-path', paths[0].pathname);
  const input = document.createElement('input'); input.type = 'file'; input.id = 'test-admin-bridge-file'; document.body.append(input);
  window.testAdminBridge = 'waiting';
  input.onchange = async () => {
    try {
      const key = await input.files[0].text(); input.remove();
      const response = await fetch('http://127.0.0.1:PORT/', {
        method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ token: challenge[1], key })
      });
      window.testAdminBridge = response.ok ? 'sent and cleaned' : 'bridge failed';
    } catch { input.remove(); window.testAdminBridge = 'bridge unavailable'; }
  };
  return 'ready';
})()
```

Вызови `preview_act` с `action: "upload"`, `selector:
"#test-admin-bridge-file"` и `paths: [<напечатанный путь>]`. Результат смотри
выражением `window.testAdminBridge`. Только после `sent and cleaned` выполни в
той же вкладке:

```js
(() => {
  const link = document.querySelector('a.groshly-login-button');
  if (!link) return 'challenge unavailable';
  link.addEventListener('click', event => event.preventDefault(), { once: true });
  setTimeout(() => link.click(), 50);
  return 'waiting';
})()
```

После перехода в приложение проверь через `preview_evaluate` только результат
следующего выражения; до `test admin verified` ничего не создавай и не меняй:

```js
(async () => {
  try {
    if (location.origin !== 'https://groshly.nexeloq.com') return 'wrong page';
    const ids = new Set(performance.getEntriesByType('resource').map(e => new URL(e.name))
      .filter(u => u.origin === location.origin).map(u => /^\/api\/finance-bots\/([\w-]+)\//.exec(u.pathname)?.[1]).filter(Boolean));
    const saved = /^\/api\/finance-bots\/([\w-]+)\/auth\/session$/.exec(sessionStorage.getItem('test-admin-session-path') || '');
    if (saved) ids.add(saved[1]);
    if (ids.size !== 1) return 'session check unavailable';
    const path = `/api/finance-bots/${[...ids][0]}/auth/session`;
    const response = await fetch(path, { credentials: 'include' });
    const session = await response.json();
    return response.ok && session.authenticated && session.profile?.telegramUser?.username?.toLowerCase() === 'tgmanage770'
      ? 'test admin verified' : 'wrong account';
  } catch { return 'session check failed'; }
})()
```

Останови мост через SIGINT: временный ключ будет удалён. Если процесс убит
принудительно, удали напечатанную временную папку вручную. При `bridge failed` остановись: если команда
сообщила `CLEANUP FAILED`, запиши ID и удали сообщение в CRM workspace Test.
Не выводи ссылку, токен, cookie или ответы API.

## Протухшая сессия или ошибка

- Страница снова показывает вход или запросы дают 401: просто запустите скрипт
  ещё раз, он создаёт новую сессию.
- `CRM send is disabled for this account`: в workspace Test у аккаунта
  @tgManage770 выключена отправка. Включить один раз под Test Agent:
  `PATCH /telegram-crm/accounts/<accountId>/capabilities` с
  `{"crmSendEnabled":true}` (на проде включено 2026-12-21).
- `No Test workspace CRM chat ...`: аккаунт @tgManage770 не подключён или в CRM
  нет диалога с ботом Groshly; это блокер для координатора, не чините из БД.
- `CLEANUP FAILED: delete CRM message ...`: удалите указанное сообщение в CRM
  workspace Test (чат @tgManage770 с Groshly) штатным удалением с revoke.
- `Session is not the test admin`: остановитесь и сообщите координатору;
  сессия не сохраняется.

## Правила

Только тестовый админ; в личном Groshly владельца ничего не создавать. Данные,
созданные при проверках, помечать `ZZ-*`, записывать ID и удалять через
приложение. Секреты, токены ботов и MTProto-сессии из БД не доставать,
`initData` не подделывать. См. раздел Groshly в `ENGINEERING_RULES.md`.

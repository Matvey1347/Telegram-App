# Nexeloq: вошедший браузер на проде под Test Agent

```sh
node tools/agents/nexeloq-test-login.mjs
```

Команда входит на `https://www.nexeloq.com` как **Test Agent** (`.env.users`,
читается внутри процесса), выбирает workspace `Test`, проверяет, что приложение
открылось без формы входа, и сохраняет Playwright `storageState` в
`~/.config/nexeloq-agents/nexeloq-test-storage.json` (права 0600). Живая сессия
используется повторно. Логин, пароль, cookie и ответы API не печатаются.
Нужен Google Chrome; `pnpm install` в своём worktree не нужен, `playwright-core`
берётся из основной папки.

## Вход в отдельный preview-браузер T3

Обычная команда сохраняет сессию Playwright, но preview использует другой
профиль. Вызови `preview_status`, затем `preview_open` с `profileId: "incognito"`,
`reuseExistingTab: false` и `url: "https://www.nexeloq.com/"`: её сессия может
быть общей с другими вкладками incognito. Выражение ниже проверяет существующий
аккаунт и workspace; чужую сессию не заменяет. Не используй профиль `default`
или чужой аккаунт. Запусти команду и оставь её работать:

```sh
node tools/agents/nexeloq-test-login.mjs --preview-file
```

Она печатает только путь к временному файлу (0600), удаляет его через две
минуты и при SIGINT/SIGTERM. Файл содержит пароль: не читай и не выводи его,
не передавай содержимое в инструменты. В `preview_evaluate` запусти выражение:

```js
(() => {
  if (location.origin !== 'https://www.nexeloq.com') throw Error('Wrong origin');
  const input = document.createElement('input');
  input.type = 'file'; input.id = 'test-agent-login-file'; document.body.append(input);
  window.testAgentLogin = 'waiting';
  input.onchange = async () => {
    try {
      const data = JSON.parse(await input.files[0].text()); input.remove();
      const api = 'https://api.nexeloq.com/api';
      const workspace = '97fe8181-8922-4706-9325-9cc98af24b62';
      const options = { credentials: 'include', headers: { 'content-type': 'application/json', 'x-workspace-id': workspace } };
      let me = await fetch(api + '/auth/me', options);
      if (me.status === 401) {
        const login = await fetch(api + '/auth/login', { ...options, method: 'POST', body: JSON.stringify(data) });
        if (!login.ok) throw Error();
        me = await fetch(api + '/auth/me', options);
      }
      if (!me.ok) throw Error();
      const user = await me.json();
      const ws = await fetch(api + '/workspaces', options); const list = await ws.json();
      if (!me.ok || !ws.ok || user?.user?.email?.toLowerCase() !== data.email.toLowerCase() || !Array.isArray(list) || list.length !== 1 || list[0].id !== workspace) throw Error();
      localStorage.setItem('selected-workspace-id', workspace);
      localStorage.setItem('telegram_system_session_state', 'active');
      window.testAgentLogin = 'ok';
    } catch { input.remove(); window.testAgentLogin = 'failed'; }
  };
  return 'ready';
})()
```

Вызови `preview_act` с `action: "upload"`, `selector:
"#test-agent-login-file"` и `paths: [<напечатанный путь>]`. Затем проверь
`preview_evaluate` выражением `window.testAgentLogin`: только `ok` разрешает
открыть `https://www.nexeloq.com/` и продолжить приёмку. При `waiting` проверь
ещё раз; при `failed` остановись. Не снимай snapshot с логином или личными
данными, не выводи данные формы, cookie или ответы API; проверяй нужные признаки
через `preview_evaluate`, возвращая только булевы значения или фиксированный текст.
Сразу останови команду через SIGINT: она удалит временный файл. Если процесс был
убит принудительно, удали напечатанную временную папку вручную.

## Пройти сценарий

Скрипт сценария положи вне репозитория (scratchpad), импорт по абсолютному пути:

```js
import { openTestAgent } from "<worktree>/tools/agents/nexeloq-test-login.mjs";

const { browser, page } = await openTestAgent(); // { headless: false } покажет окно
try {
  await page.goto("https://www.nexeloq.com/telegram-channels");
  await page.screenshot({ path: "<scratchpad>/channels.png" });
} finally {
  await browser.close();
}
```

Мобильный экран: `openTestAgent({ viewport: { width: 390, height: 844 } })`.
Для запросов к API в той же сессии: `context.request` с заголовками
`origin: https://www.nexeloq.com` и `x-workspace-id` (`TRUSTED.workspaceId`).

## Правила и ошибки

- «Выйти» в приложении не нажимай: сессию делят все проверяющие.
- `not limited to workspace Test` или `not Test Agent`: аккаунт состоит не только
  в `Test` или это другой пользователь. Ничего не сохранено; сообщи координатору.
- `POST /auth/login -> 401`: пароль в `.env.users` устарел; `-> 429`: подожди.
- Данные помечай `ZZ-*`, записывай ID и удаляй через приложение
  (`ENGINEERING_RULES.md`, Production publication test cleanup).

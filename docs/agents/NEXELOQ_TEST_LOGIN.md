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

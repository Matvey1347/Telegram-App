# Nexeloq Bot icons: message → meaning → icon

Every icon in a Nexeloq Bot (System Bot) message comes from one source,
`packages/shared/src/nexeloq-icons.ts` (set `nexeloq_emoji_v2_by_nexeloq_bot`,
style `docs/design-system/EMOJI_STYLE.md`). Templates call
`nexeloqIconFallback(key)` (`nxIcon`) or `nexeloqIconHtml(key)`; a test fails on
any other emoji in the templates (`telegram-system-bot-icons.spec.ts`).

How the custom emoji reach Telegram:

- **Reports** (publication check, «Пост заплановано» / «Пости опубліковано»,
  AI/autopilot reports): explicit `custom_emoji` icons through
  `autopilotReportIcon(key)`.
- **Every other System Bot message**: `TelegramSystemBotApiClient` turns the icon
  that opens a line into a custom emoji: every line of a plain-text template
  (`custom_emoji` entities), only the first line of an HTML message
  (`<tg-emoji>`; later lines may hold a user's post text). Icons inside a line
  (e.g. the content-plan legend) stay plain. The plain emoji stays inside as the
  fallback, and a Bot API 400 rejection resends the text as written.
- **Buttons** keep the plain emoji from the source. A button icon a client cannot
  show would leave the button with no icon at all.
- Users' own post previews are sent unchanged.
- Telegram strips custom emoji from bot messages in channels; there the plain
  emoji shows.

| Message                                       | Meaning → icon                                                                                   |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Daily publication check                       | `days` 🗓️ heading, `ok` ✔️ all published, `alert` 🔴 missed, `error` ⚠️ no posts today          |
| «Пост заплановано» / «Пости опубліковано»     | `successful` ✅, `days` 🗓️, `schedule` 📅 date, `clock` 🕒 time/timezone, `trash` 🗑️ auto-delete, `channel` 📢 |
| AI / autopilot report                         | `draft` 📝, `schedule` 📅, `stock` 📦, `costs` 💳, `successful` ✅, `failed` ❌, `planning` 🧩, `total` 🧾, `error` ⚠️, `days` 🗓️ |
| Overdue post alert                            | `error` ⚠️                                                                                       |
| Scheduled task failure                        | `urgent` 🚨                                                                                      |
| Group / account connected, link expired       | `successful` ✅, `error` ⚠️, `link` 🔗                                                            |
| Notification forwarded to a user              | `bell` 🔔                                                                                        |
| Settings, workspaces                          | `settings` ⚙️, `workspace` 🏢, `add` ➕, `edit` ✏️                                                |
| Channel sync report                           | `successful` ✅, `workspace` 🏢, `channel` 📢, `failed` ❌, `skip` ⏭️, `timer` ⏱️, `error` ⚠️     |
| Own channels, bot access                      | `channel` 📢, `active` 🟢 / `inactive` ⚪, `users` 👥, `clock` 🕒, `bot` 🤖, `sync` 🔄, `successful` ✅ / `failed` ❌ |
| Posts hub, content plan                       | `draft` 📝, `add` ➕, `successful` ✅ published, `clock` 🕒 scheduled, `days` 🗓️, `campaign` 📣, `network` 🌐, `checked` ☑️ / `unchecked` ⬜, `pin` 📍 today, `pending` 🟡, `active` 🟢, `selected` 🔵, `edit` ✏️ |
| Post flow (create / edit)                     | `successful` ✅, `error` ⚠️, `info` ℹ️, `campaign` 📣, `folder` 📁, `edit` ✏️, `link` 🔗, `media` 🖼️, `save` 💾, `draft` 📝, `clock` 🕒, `publish` 🚀, `star` ⭐ default group |
| Post import                                   | `forward` 📨, `successful` ✅, `add` ➕, `failed` ❌, `error` ⚠️                                   |
| Ad Sale flow                                  | `add` ➕, `link` 🔗, `successful` ✅, `error` ⚠️, `costs` 💳, `skip` ⏭️, `user` 👤, `network` 🌐, `library` 📚, `edit` ✏️, `draft` 📝, `clock` 🕒, `publish` 🚀 |
| Promo flow                                    | `successful` ✅, `link` 🔗                                                                        |
| Finance                                       | `money` 💰, `active` 🟢 income, `alert` 🔴 expense, `costs` 💳 accounts, `currency` 💱 transfer, `growth` 📈 / `decline` 📉 |
| Workspace stats                               | `stats` 📊, `money` 💰, `currency` 💱, `growth` 📈, `decline` 📉, `successful` ✅, `channel` 📢, `users` 👥, `active` 🟢, `campaign` 📣, `user` 👤 |
| Main menu, help                               | `draft` 📝, `adsale` 💼, `add` ➕, `money` 💰, `settings` ⚙️, `bot` 🤖, `workspace` 🏢             |
| Action buttons                                | `successful` ✅ confirm, `failed` ❌ cancel, `edit` ✏️, `trash` 🗑️                                |

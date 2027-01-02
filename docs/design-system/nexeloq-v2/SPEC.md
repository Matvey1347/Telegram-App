# Nexeloq v2 (green redesign): specification

Owner decision, 2026-12-23: apply the new design to the whole Nexeloq site with a new
green logo, and keep the current design one to one. Both live side by side; the user
switches. **v2 is the default since 2026-12-29** (owner decision); classic stays as a spare
to look things up and is not deleted. Groshly
(`products/finance`) is not part of this.

The source is the owner's private design repository (a clickable prototype and rules).
It contains real channel and finance data: never copy its data, builds or screenshots
into this public repository. This file is the spec; executors should not need the source.

## 1. How two designs coexist

| Piece | Where |
|---|---|
| Choice | saved in the account (`User.appearance`, `PATCH /account/appearance`); cookie `nexeloq-design-choice` = `<classic\|v2>.<light\|dark\|system>` paints the first frame, `apps/web/src/lib/appearance.ts`. Missing or unknown = v2. The cookie from before the switch, `nexeloq-appearance`, gives only its theme |
| Before first paint | inline script from `apps/web/src/app/(internal)/layout.tsx` |
| Runtime | `useAppearance()` from `apps/web/src/providers/appearance-provider.tsx` |
| Scope | `<html data-design="v2" data-theme="light\|dark">`; classic sets **no** attribute |
| Theme | `apps/web/src/app/(internal)/nexeloq-v2.css` |
| Switch | Profile (`/account`) → "Appearance" |
| By address | `/new/<page>` is that page in the new design whatever is saved, and the prefix stays on every link. `proxy.ts` serves the same route behind it (`lib/new-design-url.ts`); use `Link` from `components/navigation/link`, `useAppPathname`, `redirectKeepingDesign` and, outside React, `keepDesign`. On `/new` only the theme is saved, plain addresses keep their design |
| Look at the old one | `/old/<page>` opens the old design until the browser closes, the installed app starts again (`/?source=pwa`), the profile picks a design or a `/new` address is opened: session cookie `nexeloq-design-view` (`lib/appearance-override.ts`). The saved choice stays. The v2 menu has no link to it (owner, 2027-01-02); the classic menu has "Back to the new design" (`components/layout/design-view-link.tsx`); the way back drops `/new` for members whose own design is v2 |
| Installed app | `/manifest.webmanifest` starts at `/` in the member's own design; an app installed from a `/new` address uses `/new.webmanifest` and always starts in v2 |
| Bar colours | `lib/appearance-chrome.ts`: browser bar and Telegram header (Bot API 6.9+) follow the v2 theme |

Rules for every redesign PR:

1. **CSS first.** Every v2 selector starts with `html[data-design="v2"]` (enforced by
   `appearance.test.ts`). Extra files go to `nexeloq-v2/<area>.css` and follow the same rule.
2. **A new component only where the layout differs.** Branch once, at the screen or shell
   container: `appearance.design === "v2" ? <TodayV2 /> : <DashboardPage />`. Put it in a
   `v2/` folder next to the classic one. Never sprinkle the condition inside shared components.
3. **Shared logic.** Queries, mutations, permissions, drafts, validation and formatting come
   from the existing hooks. If logic sits inside a classic component, extract it to a hook
   used by both in the same PR, without changing classic markup.
4. **Classic is pixel-identical.** Each PR compares classic with `main` at 1440 and 390 px and
   reports 0 different pixels (task 9701 provides the command).
5. **Nothing disappears.** A feature missing from the design moves under "⋯" or the menu and
   stays in search. Section 6 lists the known ones.
6. Literal colours in CSS modules use `var(--nx-…, <classic value>)`.

The app paints through Tailwind palette variables, so v2 remaps the palette by meaning
instead of editing components: `blue` = action green, `emerald/green` = paid, `amber` =
waiting, `sky` = post/info, `violet` = VP, `rose/red` = error, `neutral/slate` = surfaces.

## 2. Tokens

| Role | Light | Dark (derived) |
|---|---|---|
| Page | `#ffffff` | `#0f1412` |
| Menu, inset | `#f8f9f8` | `#0f1412` |
| Card, modal, field | `#ffffff` | `#161c19` |
| Soft block, secondary button | `#eceeed` / `#f2f4f3` | `#242c28` / `#36403b` |
| Line / field edge | `#e4e7e5` / `#c9cecb` | `#242c28` / `#36403b` |
| Ink / text / caption | `#181b1a` / `#424844` / `#656d68` | `#f3f6f4` / `#c6cec9` / `#8b968f` |
| Primary button, hover, press | `#187a4b`, `#136a40`, `#0f5a36` | same |
| Link, active mark | `#23734c` | `#4fc088`, `#86dcae` |
| Paid | `#e1f3e7` + `#17663f` | `#0d2a1b` + `#86dcae` |
| Waiting | `#fff1cf` + `#8d550b` | Tailwind amber |
| Post, info | `#e5efff` + `#295eaa` | Tailwind sky |
| VP | `#eee9ff` + `#66459d` | Tailwind violet |
| Error | `#ffe8e5` + `#af302b` | Tailwind rose |

The design defines light only. Dark is ours, built from the same forest hues; the owner has
not reviewed it. Body text and status text keep at least 4.5:1 (tested).

- **Shape:** control 12 px, card 16–18, modal and sheet 22, pill 999. Spacing in steps of 4.
- **Sizes:** primary button 50 px high on phones, 46 on desktop forms; any tap target ≥ 44.
- **Shadow:** cards use a 1 px line; only the primary button and floating layers have a shadow.
- **Motion:** press and screen change 160 ms, close 180, undo bar 220, open 260;
  `cubic-bezier(.23,1,.32,1)`. Off with `prefers-reduced-motion`.

## 3. Typography

Inter variable (OFL, subset with Latin and Cyrillic, 127 KB, downloaded only in v2), tabular figures for money.

| Use | Size / weight |
|---|---|
| Screen title | 30 phone, 40 desktop / 710, tracking −0.045em |
| Money headline | 26–36 (hero 44) / 700 |
| Block title | 17–18 / 640 |
| Row title, body | 15 / 640, 450 |
| Caption | 13 |
| Field text | 16 (iOS does not zoom) |

## 4. Shell and navigation

Owner decision, 2026-12-23: take the look of the design, **keep our sections**. The menu has
the same groups, items and addresses as the classic one; the prototype's split (Today, Ads,
Posts, Money as whole screens) is not used.

**Phone:** header 62 px (menu, logo, currency, search, notifications, account). The currency button
opens the same currency, language and theme popover as on desktop. The menu is a panel that slides in
from the left; only the signed-in account sits at its bottom. Data is refreshed by pulling the page down.

**Desktop (≥ 1024 px):** pale sidebar 246 px that collapses to a 68 px icon rail; hovering the
rail slides the full menu out. The bar above the page has refresh, currency, language and theme (one
popover, `LanguageSwitcher` with `ThemeChoice` inside), search, notifications and the account. The
calendar opens from the menu.

**Order of the menu** (`sections-v2.ts`): Analytics was removed from v2 in #20143. AI is
one item under Operations with no sub-pages: `/ai` has the tabs Spending (with the monthly limit), Agents and Settings.
Scheduled tasks and Trash open from the workspace settings. The classic menu does not change.
`/ai/limits` leads to `/ai/usage`, which shows the limit itself.

**Notifications:** wide screens keep our side panel at the bell; phones open the big sheet
(`notifications/v2/notification-sheet.tsx`). Both show the same `NotificationList`.

**Sub-pages:** groups and sections fold; the open section shows its sub-pages in the menu
(Advertising: campaigns, hypotheses, promo, mutual promotion; also CRM).
What the user folded by hand is remembered on the device.

**Section tabs** (`section-tabs.tsx`): the same sub-pages above the content as underlined text
tabs in one scrolling row, used by Advertising, CRM, Resources, Posts and AI. Those pages keep the
classic tabs in the classic design (`useIsV2`). In the CRM inbox on phones the tabs sit above
the list and the bottom bar below it; an open chat hides both.

**Bottom bar (< 1024 px; browser, Telegram, installed app):** Overview, Ads, ＋, CRM, Finance.
A section the member may not open gives its place to the next allowed one. The bar is hidden
while a chat is open.

**＋** (bar on phones, "Add" button in the menu on desktop) has exactly four rows
(`createMenuFor`): sale, leads paid, mutual promotion and finance. Finance is one window with
expense, income and transfer inside; what was typed stays on a switch. A free slot and the calendar
have their own rows (`createActionsFor`). Each row links to the page that owns the window with
`?create-new=<kind>`; `useCreateRequest` opens the window there and drops the parameter. Rows
follow the same create permissions as the API; with none allowed the ＋ is not shown.

| Shared by both designs | v2 only |
|---|---|
| `components/layout/navigation-model.ts` (sections, access), `use-app-shell-state.ts`, `use-locale-preference.ts` | `components/layout/v2/*` |

`AppShell` in `app-shell.tsx` is the only place that picks a shell. The classic one can be
deleted by removing `ClassicAppShell`, `app-navigation.tsx` and `app-pwa-navigation.tsx`; v2
imports none of them.

Page addresses are the same in both designs (`/new` only goes in front), so links from the bot, search and notifications keep working. Visibility
follows the same permissions (`canOpenNavigationPath`, feature and permission ids).

**Logo:** `public/brand/v2/nexeloq-mark.svg`, original: an "N" whose right stem lifts into the
paper plane of the current logo. Used in the header, menu, login and the default tab icon in
v2. The installed-app icon (manifest, apple-touch) is one for all users and stays as it is.

## 5. Components

| v2 component | Built from | Difference |
|---|---|---|
| Title + "⋯" | `PageHeader`, `CardActionsMenu` | one primary button; search, filters, view, export and settings under "⋯"; an active filter stays visible with a cross |
| Row | table and card rows | avatar 40, title + caption, amount and status on the right, line instead of a frame |
| Status | `StatusPill` | tint + word; colour never speaks alone |
| Tabs | `SegmentedControl`, tab heads | underline in ink, 44 px high |
| Choice chips | selectors with few options | 44 px, mint when chosen; long lists keep `CustomSelect` |
| Sheet | `Modal` | from the bottom on phones with a handle, centred on desktop; close on the left, the title in the middle, the page behind is blurred |
| Step window | `Modal` + draft hooks | one question per step, progress bars, Back/Next, last step reviews everything with "Edit"; closing offers save draft / continue / delete |
| Undo bar | `ToastStack` | 7 seconds, only where the API can really restore |
| Hero | new | revenue over the forest picture (our own drawing, `public/brand/v2/forest-*.svg`) |
| Day board | `dashboard/v2/day-board*`, one `dashboard-calendar` read | channels × slots, 5 days; ad slots first, "All slots" shows every publication; an ad shows the agreed format and the real time on top, red when broken, "?" when unknown; an ad or VP outside the channel's slots has a column with its own time that day; a slot whose time has passed stays, muted and not pressable; one deal or VP over neighbouring channels is one card; no test channels (`TelegramChannel.isTest`); tap a free cell to sell, VP, promote own channels or post with channel and time filled in |

Telegram previews keep Telegram's dark colours in both themes: they imitate the client.

## 6. Screens

| v2 screen | Code today | What differs |
|---|---|---|
| Today | `operations/dashboard` | hero and day board over the full width; the classic dashboard remains available in the classic design |
| Ads: Sales | `growth/ad-sales` | deals grouped by day with amount and payment status; deal card with rare actions under "More" |
| New sale | `ad-sale-modal*` | steps: client, channels, when, format, amount, paid, post, review |
| Ads: Slots | `telegram/publication-plan-calendar` | week, month, 3 months; one calendar instead of two |
| Ads: VP | `growth/ad-campaigns/mutual-promotion` | list by status; steps for VP, own channels, folder |
| Ads: Purchases | `growth/ad-campaigns` | rows with price per subscriber; hypotheses and promos are tabs, filters button right of the tabs |
| Posts | `telegram/telegram/posts-workspace` | list, calendar, AI; editor with preview beside it on desktop |
| AI Posting | `telegram/ai-posting` | groups of settings as rows; stays per channel |
| Money | `finance/internal`, `finance/accounts` | tabs accounts (with the total), categories, operations; one "Record money" for income, expense, transfer |
| Clients, inbox | `growth/ad-sales/crm`, `components/chat` | list or board; inbox filters under "⋯" |
| Channels, networks | `telegram/telegram` | card: people, payback, prices, content until |
| Channel analytics | `telegram/telegram/channel-analytics` | same data, new blocks |
| Bots, support | `telegram/telegram-bots` | rows, bot card with versions |
| Settings, team, roles, notifications, profile | `workspace/*`, `operations/notifications` | list of rows, each opens its own window |
| Login | `identity/auth` | new colours, logo, forest picture |
| AI spending, tasks, trash | `operations/*` | rows, same functions |

### In the design, but no backend yet

Do not fake these. Hide them, or build the API in a separate task the owner approves.

| Feature | State today |
|---|---|
| "Will pay later" when creating a sale | the form has only paid or free, and free zeroes the price |
| Warning that a post overlaps another ad's top, "move to HH:MM" | no check |
| Ads per day and pause between ads | settings on the server, no screen |
| Select cells in the calendar and delete posts, ads and VP together, with undo | separate actions, a native Telegram schedule is deleted at once |
| Remove one channel from a running VP folder | only the whole folder can be cancelled |
| "Suggest a rule change" / "Confirm and apply" in AI Posting | the design audit found no server route; check before drawing |

### In the product, but missing or simplified in the design: keep it

- English interface, display currency and global refresh in the header (v2: menu and "⋯").
- Real channel, client and member photos (the prototype draws letters).
- Premium custom emoji and links to another publication in the post editor.
- AI settings per channel (the prototype has one set for all).
- Number of ad slots counted from ordinary posts, not only from the schedule.
- Prompt to change the deal currency when the account currency differs.
- Collapsible sidebar, pull to refresh, remembered page and tabs, drafts, installed-PWA mode.
- Dark theme.

## 7. Known leftovers after the foundation

- Chart colours use `var(--nx-chart-…, classic)`; values live in `nexeloq-v2/charts.css`.
- `/telegram-posts` at 390 px: "Reschedule scheduled publications" is about 12 px wider than
  the page in Inter (task 9714).
- The installed app's splash screen and icon come from the manifest and stay as in classic.
- The choice is stored per browser; Telegram's web view has its own (task 9703 syncs it).

## 8. Order of work

Tasks 9700–9722 in `tasks/`. Groups run in parallel and own separate folders.

| Group | Tasks | Needs |
|---|---|---|
| 0 | 9700 foundation | – |
| 1 | 9701 comparison command · 9702 shell · 9703 account sync · 9704 shared components · 9705 literal colours | 9700 |
| 2 | 9706 bottom bar · 9707 step window | 9702 · 9704 |
| 3 | 9708 Today · 9710 Money · 9711 Sales · 9713 Purchases · 9714 Posts · 9716 AI Posting · 9717 Clients · 9718 Channels · 9719 Bots · 9720 Settings and login · 9721 AI spending, tasks, trash | 9702, 9704, 9705 |
| 4 | 9709 day board · 9712 New sale · 9715 VP | 9708 · 9707 + 9711 · 9707 + 9713 |
| 5 | 9722 full pass of both designs | all |

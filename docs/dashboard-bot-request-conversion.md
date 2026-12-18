# Dashboard: bot request conversion

Owner request 2026-12-18 (tasks 279, 282): one big number at the top of the Nexeloq dashboard.

- **Definition:** conversion = requests that came through the bot / all join requests in the
  selected period. Example: 1000 requests, 400 of them through the bot = 40%. Views are not used.
- **All requests (`total`)** = join requests observed on every tracked invite link of the
  workspace's dashboard channels (all source kinds), per the period activity of
  `TelegramChannelTrafficAttributionService.periodLinkActivities` (invite-link snapshots).
- **Through the bot (`bot`)** = the same requests on links of kind `BOT` (bot-tracking campaign
  links and the channel's bot link): the person went through the System Bot first.
- **Cache (R282):** past days are stored in `DashboardBotRequestDay` (per workspace wall-clock
  day: `totalRequests`, `botRequests`), computed once from the stored snapshots; a period sums the
  ready days. A stored day is final 6 h after it ended; before that it is recomputed at most every
  10 min. Today is a light query behind a 60 s in-memory TTL. One request computes at most 120
  missing days (older ones are filled by following requests, the card says "с даты X" meanwhile).
  No timers and no writes on an idle dashboard.
- **Since:** data starts at the first stored link snapshot of the workspace. If the period starts
  earlier, `since` = that date and the UI says "Данные с X" instead of "Нет данных".
- **No data:** only when the period has 0 requests: `conversion = null`, UI "Нет данных". A real 0% stays 0%.
- **API:** `GET /dashboard/comparison` -> `periods[i].botRequestConversion {total, bot, conversion, since}`;
  `periods[0]` is the selected period, `periods[1]` the previous equal one. Only with the traffic permission.
- **UI:** `DashboardBotConversion`: percent, "400 из 1000 заявок пришли через бота", delta in
  percentage points (hidden when either period has no data).

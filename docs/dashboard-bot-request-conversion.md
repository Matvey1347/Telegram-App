# Dashboard: bot request conversion

Owner request 2026-12-18 (task 279): one big number at the top of the Nexeloq dashboard.

- **Definition:** conversion = requests / views, the funnel step `viewsToRequests`
  of `apps/api/src/domains/growth/campaign-funnel.ts` (views -> requests -> subscribers, task 107).
- **Requests** ("заявки в бота") = join requests pending on a campaign's invite links,
  with the per-campaign rule of `campaignInviteWindowMetrics` (same as the campaign list).
- **Views** = `AdCampaign.sourcePostViews`.
- **Scope:** ad campaigns placed in the selected period (`campaignPeriodWhere`), excluding
  `excludeFromAnalytics`. A campaign counts only if both views and requests are known
  (`aggregateRequestConversion`), so the numerator never has requests without views.
- **No data:** no campaign measured, or views sum to 0 -> `conversion = null`, UI "Нет данных". A real 0% stays 0%.
- **API:** `GET /dashboard/comparison` -> `periods[i].botRequestConversion {views, requests, conversion}`;
  `periods[0]` is the selected period, `periods[1]` the previous equal one. Only with the traffic permission.
- **UI:** `DashboardBotConversion`; delta in percentage points, hidden when either period has no data.

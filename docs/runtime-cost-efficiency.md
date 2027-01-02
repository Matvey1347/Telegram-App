# Runtime cost efficiency

### CRM audience classification from messages

Outgoing messages that pass a cheap text check carry a pending flag in the
message row; edits can also set it. Linking a dialog can mark that dialog for
post-commit audience reconciliation. No separate write or classifier call is on
the send path. A partial index finds pending rows, and a worker wakes at startup
and after a local message batch commit, including batches without an offer, to
recover work whose wake was lost. Each otherwise idle batch can cause up to three
empty pending/retry reads; concurrent wakes are coalesced by the running worker.
It processes at most 50 messages per pass, continues
after 250 ms when full, and uses a due timer for individual failures (five
minutes). Empty queues have no periodic polling. A crash between commit and
the local wake can leave work until the next local wake or restart, as with the
purchase audience queue. Each candidate costs a message read and a flag update;
price-looking messages additionally use the existing bounded pricing reads.
Rows and their pending state are deleted with the message.
Legacy peer attachment reuses the existing coalesced six- and 45-second sales
wakes because its caller owns the transaction; each wake can add one empty
reconciliation and one empty message read.
System-created audience tags enqueue history in their transaction and use the
same coalesced wake when their caller owns that transaction.

The one-time history job has one persistent summary row per eligible workspace.
At startup it scans audience-tag definitions once to discover workspaces whose
definitions appeared during rollout; later tag creation wakes it explicitly.
Before the message scan, it pages through audience assignments on already
linked dialogs (50 per page) and reconciles each one, including its workspace
tag lock and assignment reads. Price candidates also check for unresolved
legacy dialog assignments before classification.
It starts after a 15-minute rollout window, uses a renewable five-minute lease,
and scans at most 50 outgoing messages per page using a partial workspace/time
index, with at least five seconds between completed pages. A cursor and
aggregate counts are saved after each page; retries may
revisit a page, while assignments remain idempotent. Completed rows retain the
scan and approximation totals. Current CPM is always an approximation for old
offers; nearest available historical view samples can also be approximate.
There is no idle timer after all work completes and no Telegram call or wait in
the publication lane. Five new indexes (four partial) are created concurrently. For
N historical messages, the scan uses at most `ceil(N/50) + 1` page reads;
only price-looking candidates trigger the existing per-message classification
and channel-pricing reads. Thus 100, 10,000, and 100,000 messages require at
most 3, 201, and 2,001 page reads respectively, excluding price candidates,
claims, retries and the cost of those pricing reads.
If an edit removes the offer entirely, the last known price classification is
retained; subsequent valid offers can still replace it, subject to manual and
legacy assignment priority.

### CRM purchase audience delivery

Each audience-configured purchase statistics update appends one independent event
in the existing transaction. The worker checks the indexed queue at startup and
after local purchase wakes. An empty queue needs two indexed reads per wake and
no recurring idle query. A full batch of 50 schedules another pass after 250 ms;
existing delayed events and database failures use a due timer. If the writer
crashes after commit before its local wake, a surviving instance can leave the
event pending until its next purchase wake or a server restart. Processing and
deletion are atomic. The worker does not call Telegram or the publication lane;
processed events are deleted, including those whose contact or tag no longer exists.

### CRM audience tag conflict repair

The migration queues workspaces that have both audience tag definitions. Each
queued workspace is checked immediately and once more after 15 minutes to cover
the rollout; an empty queue causes no writes or polling after the startup reads.
A claimed workspace processes at most 50 conflicts or deferred purchase tags
per batch, with workspace-scoped reads and a renewable five-minute lease.
Errors use a due timer with exponential backoff from 30 seconds to one hour;
shutdown cancels the timer. The worker also drains legacy purchase retry rows
left by earlier versions; successful work deletes its queue rows.
Price comparison runs only for an existing conflict, with one channel pricing
read per plausible outgoing offer and indexed nearest-post lookups when the
message date has no view sample. The job never calls Telegram or the
publication lane. Current CPM is an approximation when historical CPM is absent.
With no conflicts or deferred purchases, two passes cost approximately 16 DB
operations per queued workspace, plus queue-empty reads: about 16 operations
for either 1 workspace/2 channels or 1 workspace/100 channels, and about 160 for
10 workspaces/1,000 channels. Channel count affects work only when there is a
price to classify: the pricing calculation uses at most 60 posts per channel
from an indexed 50-day window; an additional indexed nearest-snapshot lookup
may scan older posts if that window is empty.
Legacy contention creates at most one retry row per contact; retries remove rows
after success, with no recurring idle wake for this repair worker.

### CRM runtime startup diagnostics

Each API startup performs one existing bounded (101-account) CRM eligibility read, including on compatibility hosts where the runtime is disabled, and emits one warning with only booleans and the account count. A disabled runtime opens no Telegram connection and takes no lease. Initial-sync request-scoped providers are resolved only when a truncated difference needs reimport; imports share the existing in-flight map across request contexts. With no CRM accounts the startup adds no lease write.

### CRM recovery after a failed connection

Only an enabled CRM runtime with connected accounts retries a denied runtime lease, once per 91 seconds until it owns the lease or shuts down. A standby instance performs at most 950 indexed lock attempts per day; no MTProto connection opens without the existing lease. A failed account retries with jitter, capped at one attempt per 150–300 seconds after eight failures (288–576 attempts/day for one persistently failing account); successful recovery resets the counter, revoked sessions stop. Large differences are written in batches of at most 100 updates, with the Telegram checkpoint committed only after the final batch. A truncated difference triggers the paginated initial import, scans changed chats back to the old checkpoint in pages of 100, persists page progress, and resumes incremental recovery from a captured baseline. Legacy truncation markers without a date scan available history from the beginning. No Telegram messages are sent.

### Missing future native schedule recovery (R20179)

Only an explicit per-post request reads Telegram: one original-sender queue,
one exact scheduled-ID lookup, and one bounded history read with a second queue
read (up to 500 history messages). Bot permission checks use the existing
conversion preflight. The serializable update adds set-based ownership reads for
the IDs returned and one post update; unclear or incomplete evidence writes
nothing. There is no timer, idle polling or work in the publication lane.

### Workspace job recovery during deployment (task 10044)

Each API process with registered job kinds checks the queue once a minute for
ten minutes after bootstrap, in addition to the ordinary event and due-time
wakes. Ten minutes conservatively covers the stated 5–8 minute Railway rollout;
the actual process overlap has not been measured. Each empty check performs two
indexed reads and no write, regardless of workspace or channel count. The series
then ends, and shutdown cancels it. Atomic claims and leases still prevent two
processes from taking the same job; a busy admission also wakes the runner.

### Links in channel endings (task 240)

`TelegramEndingLinkCheckService` runs at the end of every `telegram.channels.full_sync` task run, daily or manual, with no timer of its own. It opens the public t.me page of each distinct invite link in the channel endings and in the closing lines of ordinary posts scheduled for the next three days, one at a time, and reads the dead-looking ones once more. No new page is opened after 60 seconds; the last one may take 5 more. No Telegram account or bot is used. A pass costs two bounded reads (500 channels, 1000 posts). Only when a link is dead does it add one read of the workspace owners and one insert, which stores at most one notification per link, channel, owner and calendar week. An unclear answer, or a pass in which three or more links all look dead, warns nobody, and an error never fails the sync. Endings with a public `t.me/username` are not checked.

### Bot publisher rights pre-check (task 9163)

`TelegramPublisherRightsPrecheckService` runs as its own maintenance task `telegram.managed_posts.rights_precheck` (never a publication lane, never sharing the overdue report's deadline: task 9551) and wakes only when a channel with bot publishers has a local `SCHEDULED` post within 60 minutes. Per bot–channel it calls `getChatMember` (plus `getMe` once per token per pass) at most once per 30 minutes; a fresh `lastCheckedAt` is reused, so idle channels, channels without bot publishers and 100 channels with no near post cost no Telegram call and no write. Due time comes from three bounded reads (local posts inside the horizon, capped at 1000 with a warning when reached; the next post beyond it; the bot rows of channels with a post inside it). A channel is looked at when a post entered the horizon since its last full evaluation or its rights went stale; a network error or an unstored warning retries after 5 minutes, a channel without a chat id after 30 minutes, both in a singleton in process memory, apart from the request-scoped service (a restart only repeats a deduplicated check). The task's extra cost is one `ScheduledTaskConfig` row and one run record per wake. The only write is the existing source-access upsert, plus one notification per post and outcome. Disabled by having no bot publisher rows.

### Autopilot history retention (task 368)

Finished autopilot runs older than 90 days are deleted by the existing daily `operational_history.cleanup` task, not by the autopilot wake, so disabled channels are cleaned too. An idle pass is one indexed read; a full one deletes 500 runs per batch with their stages and notification deliveries (cascade). No new timer, task or publication-lane wait.

### Search for clients on the subscription (task 9504)

The category `AGENT_CLIENT_SEARCH` runs only on the workspace's ChatGPT subscription, with live web search and at most 200 seconds per request. Without a subscription the request is refused before admission (`AI_SUBSCRIPTION_REQUIRED`); a failed or limited run never continues on the paid API, whatever the fallback setting is. It takes one of the account's six slots, so posting keeps the others.

Places found by the client search are kept as at most 300 lead sources per workspace. Each has its own next check: a day after new clients were found there, then twice as long after every empty check, up to 30 days. When the room is over, places that stayed empty for three checks or more give it to new ones; a client is kept even without room for its place. There is no timer of their own: the daily run reads the due ones among the sources of the workspace, at most 1000 rows.

The agent «Поиск клиентов» (off until the owner turns it on) runs once a day through the common agents schedule: at most two searches one after another (up to 6 due places, then new ones), each repeated once if the answer cannot be read. It then opens the pages of the found contacts itself, at most 24 pages of 2 MB with an 8 second limit, and saves everything in one transaction. A run with nobody new sends no message.

### Lead agent plan (task 63)

`AgentPlanItem` rows are written only together with a weekly report or an alarm (at most 7 lines from the model plus one per fallen channel) and by the owner's own clicks; there is no timer, task or extra AI call. The page reads the open lines and the decisions of the last 90 days by index: only the owner's clicks add rows there, and a weekly plan replaces unanswered ones. The agents overview adds one indexed read of channels with the autopilot on.

### Workspace notification linking

The settings page checks connection status only while a user-initiated link is valid and the page is visible. It checks every four seconds for the first minute and every fifteen seconds afterwards, stops on confirmation or expiry, and refreshes on return to the page. Each check reads one workspace; avatar downloads are cached for five minutes (failed lookups for twenty seconds). Idle pages and the other 100 channels do not trigger this work. There are no recurring server jobs, extra database writes, or retained photo records.

This is the production engineering standard for Neon and Railway. Cost must
follow useful work, not application uptime or the number of rows stored.

### Leads deal composition in the calendar

An authorized calendar read with visible leads placements adds one workspace-scoped
batch read for those deal IDs, selecting sale and channel IDs plus the explicitly
assigned network's ID and workspace. It reads at
most 5,001 placement rows; if the budget is exceeded, no composition is returned
and the UI does not infer a network from an incomplete set. No leads placements
or no sales right means no additional read. For 2, 100, or 1,000 channels the
extra query count remains one per existing calendar batch; rows and response
size depend on the visible deals, capped by that budget. There are no timers,
writes, external calls, or new retained data. Production resource use is not yet measured.

## Core principles

- An idle system should approach zero useful compute and zero database activity.
- Prefer event-driven or due-driven work over polling. No work means no write.
- Stored entities do not justify a worker per entity: process only enabled,
  relevant workspaces/channels and use bounded batches.
- Manual and automatic operations are separate flows. Correctness, workspace
  isolation, idempotency and restart recovery come first; then choose the
  cheapest correct implementation.

## Required review before implementation

Review cron/interval/timer/persistent connections, frontend refetch, queues,
DB writes and histories, persisted logs, external/Telegram calls, egress,
large read models, N+1, repeated upserts and unbounded table growth. State why
the work is necessary, what happens when it is empty, and how it is disabled.

## Workload model

Calculate workload units before applying provider prices:

```text
runsPerDay = 1440 / intervalMinutes
dailyExecutions = runsPerDay × activeWorkspaces × activeChannels
dailyDbOperations = dailyExecutions × averageDbOperationsPerExecution
monthlyDbOperations = dailyDbOperations × 30
work = runs × activeChannels × postsPerChannel × operationsPerPost
```

Estimate DB wakeups/reads/writes, rows scanned/created, external calls, CPU,
RAM baseline and egress for 1 workspace/2 channels, 1/100, and (when SaaS-wide)
10/1000. Provider prices change; apply current rates only after this workload
estimate.

## Neon and Railway checks

Any Postgres query can prevent Neon scale-to-zero. Do not use heartbeat queries,
1–5 minute empty polling, frequent `findMany` across tenants, or writes when
state is unchanged. Use indexes, selective bounded scans and batches. Histories
need retention and snapshots need a product reason.

For Railway, account for timer/CPU loops, RAM baseline, long-lived Telegram/API
connections, reconnect storms, JSON work, egress and disabled workers that are
still alive. Reuse connections inside a bounded operation and keep services
able to sleep or move to a serverless-style runtime later.

### CRM history and message batches

An opened thread already reconciles a bounded recent window. If Telegram
returns no changes, the CRM client keeps its cached pages. A thread with 20
loaded pages previously dispatched up to 20 redundant history requests in this
case and now dispatches zero. A changed thread still revalidates its pages.

Message batch classification builds one set keyed by conversation and external
message ID and classifies saved rows in linear time. A synthetic CPU benchmark
with 1,500 saved rows and 1,000 incoming keys spread across 100 dialogs measured
13.3 ms before and 0.75 ms after for two membership passes. The benchmark
excludes PostgreSQL and network time.

Batch size, indexed query scope, retention, and the number of database calls
are stable. An idle workspace and a 100-channel workspace introduce zero new
periodic work, writes, or connections. Fewer redundant reads can reduce network
traffic and database wakeups. Production CPU, RAM, and latency were not measured.

## Background job standard

Every job documents why it is background rather than event-driven, its minimum
frequency, empty-run DB query count, `nextDueAt` source, restart recovery,
idempotency, duplicate-worker protection, 100/1000-entity behavior, automatic
disable condition and result retention. A new one-minute polling job is
prohibited without explicit technical justification.

Persist the next due occurrence and arm one timer to it. On bootstrap load the
nearest due work, execute due/missed occurrences with leases/claims, then
recompute the next wake. Re-arm after config changes. A timer is acceptable;
a recurring database query that merely asks whether work appeared is not.

Job output is one aggregate summary (considered, skipped, processed, changed,
failures, duration), not an INFO record per item.

### AI Posting Autopilot activity

The channel's Autopilot status response reads up to ten recent runs, with up to
eight recorded stages per run, from the existing workspace and channel index.
The same read serves page entry, return to the tab and the refresh action.
The journal reuses stored run and stage records. Opening it for one channel
does the same amount of work whether the workspace has two channels or 100.

### Publications summary

`GET /publication-summary` runs when the page is opened: the channel list, one
aggregate over managed posts and one over AI Posting generations (the last only
with the right to see AI costs). The number of reads does not grow with channels;
both aggregates use the existing workspace and channel indexes. No timer, polling
or write.

### Workspace agents

`agents.run_due` wakes only at the earliest `AgentState.nextRunAt`: a subject
(for example a channel) is due a week after its last success, a failure is
retried after six hours up to three times, and an enabled agent looks for new
subjects once a day. Manual requests set `nextRunAt` to now. With no enabled
agent there is no timer, query or write. A run lease (20 minutes) keeps one
agent of one workspace in one process; after a crash the lease expires, the run
is closed as `INTERRUPTED` and retried by the same rule. One pass does at most 20
runs or ten minutes. For 100 channels that is about 100 runs a week, each with a
few small reads and two or three paid calls; `AgentRun` and `AgentChange` grow by
about 60 and at most 150 rows per channel a year and are kept, because they are
the history the owner reverts from. The switch of the agent or «остановить всех»
disables it at once: a run in progress checks both before every paid call and
inside every write transaction.

The publication agent (`telegram-content-agent`) reads two months of one channel's
posts from PostgreSQL and makes two or three calls of the cheap model, about $0.002
per channel a week. Comments are read once a run over one MTProto connection of at
most 30 seconds, for up to 12 posts and 60 comments each, and only when no post of
the workspace is due within two minutes; otherwise the report says that comments
were not read. Raw comments are not stored.

The lead agent (`lead-agent`) looks once a day: two dashboard summaries, one query
over all channels and a few counts. Thresholds in code decide whether something is
wrong. The model is called once a week for the full report and on a new alarm, about
$0.001 each time; a calm day costs nothing and sends nothing.

A question in its chat reads the same numbers once and makes one model call, two when
the reply is unusable. It runs only on the owner's message; the page does not poll.

## Database, logging and retention

**Unchanged state means no write.** This applies to metrics, sync results,
snapshots, caches, heartbeats and logs. PostgreSQL is not a dumping ground for
ordinary INFO logs. Keep audit, financial/security events, warnings, errors and
explicit operational events; successful HTTP completions and interval telemetry
are console/provider-only unless an opt-in diagnostic setting is enabled.

In-process resource monitors may sample frequently, but persist only threshold
transitions, a hysteresis-based recovery, and a throttled reminder. Log buffers
arm a one-shot flush only while entries are queued; an empty buffer must not
keep a recurring timer alive.

Every append-only table specifies purpose, owner/time index, projected growth,
retention, aggregation/downsampling and cleanup. Batch cleanup and avoid
per-row scans.

For bounded external metric windows, batch-read the persisted rows by their
incoming identifiers, compare in memory, and write/snapshot only changed or
new rows. Do not infer that every historical row absent from a recent window
has changed; recalculate aggregates only for dates touched by a real change.

### Telegram sync history policy

`TelegramPostMetricSnapshot` remains because campaign, placement and admission
analytics consume its time series. It is written only when an incoming post
metric changes; retention or downsampling requires an equivalent aggregate for
those consumers. `TelegramChannelAudienceSnapshot` is created by changed post
metrics, or by daily analytics only when post-metrics is not selected.
`TelegramChannelDataSource` records meaningful source-status transitions;
identical SUCCESS metadata is suppressed while failures remain auditable.
Scheduled batch success is represented by its task run summary, not a
per-channel PostgreSQL INFO log.

### Placement search

The scheduled daily analytics run looks for our links in partner channels
(R109): at most ten campaigns and mutual promotions of the last three days, 15
seconds of reading each. It has no timer of its own, and with nothing placed
lately it makes two database reads and no Telegram request. It prefers an
account that does not publish, stops after FLOOD_WAIT, and yields to an MTProto
publication within five minutes; the next daily run looks for the rest.

### Telegram invite-link catalog sync

`telegram.invite_links.sync` runs daily at 23:00 Europe/Warsaw (editable), before the midnight channel full sync, so links created
outside Nexeloq reach the link catalog the same day. It is discovery only: it
inserts links missing from the catalog with `createMany(skipDuplicates)`, so a
row created concurrently by registration or the daily sync is left untouched,
and it never updates known links. Counters, revocation and history of known
links stay with the daily full sync and the campaign/VP flows, so this task
adds no history rows and no catalog writes when nothing is new.

It covers active, non-archived channels with automatic sync and invite-link
sync enabled that have an MTProto source with invite-link rights on a
connected account with MTProto publishing disabled. Arming uses exactly that selection. It is re-evaluated when
the invite switch changes, on archive/restore, account login, removal and
dialog sync, after each daily full sync, and when a run finds no channel (which
disarms a stale config). The account comes from stored access records only (no
network access check, so no deadline-cancelled read on a shared session), and a
channel without an invite-capable account is skipped, never served by a
posting account.

The emergency switch `INVITE_LINKS_DISCOVERY_ENABLED` is on by default and can be set to `false`. While it
is off, configs are created disabled and stay disarmed, and the task cannot be
enabled or run by hand, so the idle cost is zero.

MTProto budget per workspace run: at most 60 channel reads (one
`getAllChannelInviteLinks` connection each); larger workspaces rotate through
their channels across daily windows, so every channel is read within
`ceil(n/60)` runs. Reads are at least 3 seconds apart. A FLOOD_WAIT, thrown or
reported in a partial read, defers every channel of that account until the
wait is over, across runs, without further calls (in-process state; one API
replica). Deferred channels are not failures.

Per run: one connected-account query and one channel query. Per channel read:
about four small reads to pick the account (source access, bots, accounts, the
chosen account), one bounded URL lookup against the catalog, and Telegram
requests for channel resolution, the admin directory, one page of active and
one of revoked links per creator admin (more pages only above 100 links per
admin), and a creator profile-photo download per creator admin for each list
(links older than the `inviteLinksSyncFrom` cutoff download no photo).
Attribution maps are built at most once per run and only when a new link
exists. A partial read keeps found links and is reported; a run where no
channel was read completely (and none was only deferred) fails. Scheduler
bookkeeping (claim, run row, next occurrence) writes on every run, like any
task. With no eligible channel the task is disarmed and does not wake.

Peak for one workspace with 100 channels, 2 creator admins each: a run reads
60 channels over at least 3 minutes, about 10 requests per read (1 resolution,
1 directory, 4 list pages, up to 4 small photos), so at most about 10 requests
in a burst and about 3.3 requests per second on average while it runs. All 100
channels are read within 2 runs (2 days). Per day: at most 60 channel reads,
about 360 list/resolution requests plus up to 240 photo downloads, about
300 small database reads, and catalog writes only for new links.

### AI Posting post performance

The AI Posting performance task runs hourly because 24/72/168-hour age points
need bounded capture windows. It scans only channels with AI Posting settings
and posts near those age points. A channel makes at most one existing metrics
sync call per run, and only when a target age point is due and has no in-window
snapshot; an empty run makes no MTProto calls. Each selected sync is capped by
the count of posts from the last eight days plus five (and the metrics service's
existing hard cap). Performance recomputation/backfill processes at most 500
posts per run, in batched database reads and writes, with recent posts refreshed
at most about once every 20 hours. No AI calls or frontend polling are used.

At 100 enabled channels the bounded upper case is 100 Telegram sync calls per
hour when all channels have due points, plus one settings read, one due-post
read, one post-count query, one backfill-candidate read, at most 100 channel
comparison reads, and cross-promotion lookups in chunks of 500 managed posts.
An empty no-due run has zero Telegram calls; after backfill and stale young-post
refreshes are caught up, it also has zero performance writes.
`TelegramPostPerformance` stores one durable row per
synchronized post; this is historical product data with no scheduled cleanup.
The hourly batch can write up to 500 rows while backfill is catching up, then
only stale young-post rows and posts whose target snapshot changed. This adds
bounded Postgres work and Telegram egress only at real measurement points; the
job uses the existing scheduled-task lease/lock and one aggregate run summary.

Before adding metric-history retention, preserve the query windows used by ad
sales placement analytics and campaign admission analytics (`metricSnapshots`
and raw `TelegramPostMetricSnapshot` SQL). The next retention migration must
first replace those reads with daily aggregates, then retain raw snapshots for
the verified maximum attribution window plus a safety margin; it must run from
the daily maintenance task in bounded batches, never from a frequent poll.

### Telegram post batch dispatch

System Bot post batches are admitted at no more than 50 imported posts, 100
channels, and 5,000 expanded deliveries. Import consumption and dispatch are
database-only HTTP operations; Telegram publication and expiry deletion run as
bounded, leased, due-driven work. Dispatch must not open one request, stream,
timer, or transaction per delivery, and it must never hold a database
transaction across a Telegram call.

The batch lifetime is an immutable delivery snapshot of 24, 48, 72 hours, or
permanent. Its deletion deadline starts at the confirmed publication time, not
the requested schedule time. Permanent deliveries create no deletion wake.
Frontend countdowns derive from that persisted deadline using one
visibility-aware clock and never refetch per delivery.

At the maximum 50-by-100 fan-out, expect at least 5,000 managed posts, 5,000
delivery rows, 10,000 managed-post revisions, and 5,000 Telegram publication
calls before media or long-text fan-out. Materialization therefore uses bulk
writes, worker pages are bounded, and remote deletion is grouped by workspace
and channel. Media egress scales with channel count; aggregate media/fan-out
limits must be reviewed before increasing any batch ceiling.

## CRM custom emoji assets

The authorized asset endpoint intersects requested document IDs with live
messages in the workspace and conversation. It reads compressed assets from
the workspace cache before calling Telegram. If a development API has a
local System Bot, it can resolve a cache miss without opening a second MTProto
session. If neither transport is available, the UI keeps cached assets and
falls back to the emoji's text.

The existing CRM account sync continues the emoji scan across stored chats.
A partial index limits that scan to messages with custom emoji metadata. A
sync reads up to 400 such rows per account and normally resolves at most 15
uncached assets in batches of five. A single message may exceed the normal
budget, so its assets are processed together. No timer or publication worker
is added. A sync that finds no new rows performs no checkpoint writes.
Optional emoji hydration failures do not fail the message sync.

Inserts are idempotent per workspace and document. The next scheduled
workspace sweep retains the newest 256 assets, up to 96 MiB of compressed
payloads after pruning. Workspace deletion cascades to cached assets.
Across 100 independently opened chats with five unique uncached documents
each, the upper estimate is 100 document lookups and 500 MTProto downloads
(or up to 1,000 metadata and download calls through the local Bot API).
Cached assets make no Telegram requests. The work scales with distinct
document IDs in CRM chats and enabled CRM accounts. Publication channel
count does not change the baseline.

## Frontend rules

Do not add `refetchInterval`, duplicate polling, per-row detail requests,
N+1 HTTP, broad domain invalidation, or heavy collection models without need.
Use shared narrow query keys and server-provided compact read models. Frontend
polling is backend cost and must pass the same review.

Long-lived browser streams must stop while their document is hidden and resume
with a narrow reconciliation read when it becomes visible. Hidden tabs must not
consume HTTP connection slots or hold duplicate realtime subscriptions.

## Required handoff

Cost-sensitive handoffs include: idle behavior; recurring jobs; estimated DB
queries/writes and external requests; 100-channel estimate; table/retention
impact; Railway CPU/RAM/network impact; cost reductions made; and any remaining
correctness-over-cost tradeoff.

### Ad campaign request tracking

Cross-channel tracking keeps its scope and opening counters separately from the
campaign's acquisition links. The scheduled workspace channel sync attaches
newly available destinations in one batch and forces an invite refresh only for
channels with tracked links. The existing sync reads up to 12 tracked links per
channel that were missing from the catalog or had incomplete counters. Each
fallback requests a one-row importer page when Telegram omits an aggregate.
There is no additional timer or idle poll. Existing invite snapshots are reused
for attribution and completed tracking windows keep their historical counters.

### Workspace creative encyclopedia

The Ads header loads the encyclopedia only when opened. The list reads up to 20
creatives per section and batches comment and attachment metadata with the page.
Copying all sections walks the same cursor pages without downloading file bytes.
Files are fetched individually when a user opens a preview. The workload is the
same with 2 or 100 channels, with no polling, background writes, or external
calls. Neon can idle between interactions and Railway has no additional
resident processes.

Entries and mentor comments remain as workspace knowledge until their entry or
workspace is deleted. A single private attachment per entry is capped at 10 MiB
and stored separately from list metadata. For 100 entries, attachment storage
is bounded at 1,000 MiB before database overhead. Deletion cascades to the file
and comments. There is no automatic expiry of user-created notes.

### Dashboard acquisition and sales

The period summary uses the existing dashboard cache and stored Telegram
observations. It does not start timers, fetch Telegram history remotely, or add
writes or retained records. For 100 channels, channel and source lookups are
batched. The traffic query uses the workspace/invite-link/time index for one
baseline and a date range per link. It sends one aggregate per measured link
back to the API. The all-time view reads the available observation history, so
its cost grows with stored snapshots. Sales counts are grouped in PostgreSQL. A second workspace-scoped aggregate reads posted receipts for seller revenue only when the viewer may access both finance and sales. Idle dashboards add no polling or connection activity.

The bot request conversion card (R282) sums `DashboardBotRequestDay` rows: one small row per workspace and day, written once from the stored invite-link snapshots (final 6 h after the day ends, at most 120 missing days per request, today behind a 60-second in-memory cache). No timers; an idle dashboard does not read or write them.

The capital chart reuses the member finance allocation in a fixed batch of
workspace reads, with income limited to the selected period and no member
timeline load. Historical contributions are needed to attribute each receipt
to the investors present on that date. The account total reuses the balances
already in the dashboard response and adds no client request.

The advertising revenue card reuses the valued period ledger. Payment status
is selected in the same batched ledger read so voided receipts are excluded.
The card adds no separate endpoint, scheduled work, or per-channel request.

The channel break-even report adds one batched VP read over overlapping
placements. It uses stored opening and closing counters and indexed
invite-link observations, then returns one result per link for the API to
combine with the existing traffic read. A changed request price updates one
workspace row on blur or Enter. The response patches dashboard cache entries
without fetching a second summary. Price editing adds zero periodic requests,
and at 100 channels the report adds no per-channel round trips or workers.

The Dashboard channel break-even section reuses the invite-link activity and
period ledger read. It adds one batched subscriber-change read using bounded indexed audience
snapshot lookups and batches payment allocations with period receipts. At 100 owned channels, the
response adds up to 100 compact rows, with a fixed number of database reads
and no additional client request per channel. Entering a price recalculates
the estimate in the browser. The dashboard adds zero idle polling, database
writes, saved history, or calls to Telegram. Neon can still sleep between
visits and Railway has no additional worker or resident workload.

### Publication coverage notifications

A subscribed workspace has one indexed due timestamp. The existing due-driven
task reads at most 30 due workspaces per execution. It uses one active-channel
read and one batched booking summary for all included channels in each workspace.
At 100 channels that is still one batched booking summary. Telegram receives
at most one message per coverage threshold per 15 channels, and only when a
threshold is reached. There is one next-date write per checked workspace and
none for disabled workspaces. In-app notifications use existing retention. For a Telegram route, each
successful batch records one receipt on the workspace. A receipt keeps only
keys for that local date, so a partial failure can resume without resending
already confirmed batches. At 100 channels there are at most eight Telegram
batches across both thresholds. Autopilot sends one report per run via the
selected workspace route and reuses the existing delivery ledger, retries and
retention. The three routes are the app inbox, the workspace Telegram group
and the workspace's connected personal account. The default route is the
group. No new timers, idle polls or per-channel workers are introduced. A
channel preview does one scoped read, and a generic example needs no
channel read. Both use the delivery message format.

### Daily publication check

Once a day a workspace receives a report for its previous local day on the
route chosen in the notification settings (the Telegram notification group by
default, the personal chat with the system bot, or off): per channel, how many planned posts were
published. Channels with unpublished posts come first in a separate red group;
channels with nothing planned are omitted, and no message is sent when nothing
was planned at all. The check shares the existing due-driven notification task
and persists its own indexed due instant (09:00 workspace time). It reads only
stored post states: one grouped post read, one channel read and one owner read
per workspace, with no Telegram reads and no access to publication claims,
journals or the delivery lane. At 100 channels that is still one grouped read
and typically two Telegram messages, packed by text length (at most 90
channels each). A delivered
batch stores a receipt for the reported date so a retry does not resend it. A
failed delivery moves only that workspace's due instant one hour ahead; other
workspaces and the coverage reminders continue. When Telegram definitely
refuses the group (the bot was removed), the check waits for the next daily
occurrence instead of retrying hourly. Channels excluded from publication
notifications are not reported. A workspace whose
route is off or not connected is never selected, so it adds no timers, reads or
writes. Changing the route re-arms the check once; the settings preview builds
its sample without reading posts. Receipts are
replaced daily and need no separate retention.

Known limits of the count: a published post keeps only its actual publication
time, so a post planned for 23:40 that went out at 00:20 is counted in the next
day and is absent from its planned day. A post whose outcome is not yet
confirmed with Telegram (still `SCHEDULED` or `PUBLISHING` after its time) is
reported as not published. The reported day is the day before the run, so a
report missed during a full-day outage is not sent later.

### Campaign invite intervals

The existing invite sync checks up to 12 tracked links per channel, including
active campaign links with complete catalog metadata. A direct campaign link
uses one bounded request for the live pending count. At 100 active channels
this is at most 1,200 direct checks per invite-sync pass. One batch read per
workspace selects at most one stale configured interval per included channel.
The existing range reader retries an interval no more than daily and paginates
within its Telegram limit. Both paths use the existing sync cadence and link
snapshot retention. Work remains idle when there are no active campaigns.

### Mentor advice and AI Posting report costs

Standalone mentor advice uses the same workspace-scoped creative page and
retention. It stores one text row and requires no System Bot session or
attachment lookup. Opening or copying a section remains bounded by the
existing cursor page size and is independent of the number of channels.

Autopilot groups the existing run-indexed AI ledger by result and operation
stage in one per-run read. Confirmed charges are split into saved or ready
drafts, unsuccessful attempts and shared planning. Unknown receipts stay
unconfirmed. The preview reuses the delivery formatter with example amounts.
There are no new timers or database wakeups while idle. For 100 active channels
the maximum remains one grouped read per run, including the fatal-run report.

### Scheduled and published Telegram confirmations

Settings reuse the workspace lookup that already chooses the notification
recipient. Channel icons and links come from the existing batched channel reads.
At 100 channels the notification still performs one recipient lookup and uses the
existing Telegram send, with the existing Unicode fallback on explicit rejection.
The website loads the sample on demand for a single selected channel. No new
worker, polling, history, or idle database activity is introduced.

### Campaign bot attribution and invite account selection

Campaign results use one batched exposure query for the destination channels
with shared bot links on the requested page. It joins recorded ad, own-channel
and mutual-promotion placements intersecting the date range. Attribution uses changes between nearby observations, comparing measured
invite-link traffic across comparable placements or recorded reach when available.
Gaps longer than 48 hours are not spread over campaign days. Historical entries with no recorded end use the first
24 hours. Exact campaign-link counters remain separate from this estimate.

The invite-account picker checks Telegram for one selected channel on demand,
with at most three concurrent calls and a 30-second browser cache. Work scales
with connected accounts, independent of the other channels in the workspace.
There is no polling, background job or write on access checks. Existing sync
retention, write paths and idle Neon/Railway behavior remain the same.

Campaign invite rules store current queue and observed peak on one existing
window row. The existing manual refresh and due sync update both atomically
with the observation token. The form does not poll. Bot attribution adds
bounded indexed snapshot lookups for direct links of overlapping ads within the
existing batched read. With 100 channels the database request count is unchanged;
work scales with the linked channels and overlapping placements, without any
new idle Neon queries or Railway worker.

### AI spending by source

The AI usage overview groups the existing daily cube by channel, posting mode
and execution source in one statement. Finance bot receipts are a separate
product segment, and their estimates are excluded from workspace AI budget
balances. The same SQL groups channel spend across posting modes, including
legacy costs without a channel, and adds at most three rows to the overview.
The channel analytics endpoint loads when expanded and is bounded to
90 days using workspace and channel indexes. It does not fetch per-channel
details from the overview. At 100 channels there is one grouped overview read
and one channel read only for an opened panel. No new polling, provider calls,
recurring writes or retention changes are needed.

Finance bot receipts join that same statement as cube rows read from
`FinanceAiUsage`, so the totals, timeline, model and product views count them.
Nothing is copied into `AiOperation` or `AiUsageDaily`: there is no write, job,
backfill or second copy to keep in step, and budget balances are unchanged.
The read is bounded to the dashboard window (at most 90 days) and one
workspace, runs only when the page is opened, and returns the same grouped
rows as before. The table has no `(workspaceId, createdAt)` index, so the
window filter scans that workspace's receipts; add the index before the table
passes roughly one million rows.

### CRM Inbox read state

On successful MTProto recovery, CRM checks the latest 100 dialogs with a
nonzero local unread count and a known access hash for that connected account.
The check runs once per live handle after a successful response. It uses one
indexed account-scoped candidate query and at most one Telegram request. Only
changed snapshots open transactions and publish existing read events. The cap
is per account, independent of the number of Telegram channels. Recovery does
not create polling, a new worker, or retained records.

Opening a CRM thread reads stored history and reuses the existing realtime
stream. The chat list preloads one additional cursor page at first, then fetches
near the end of the loaded list. Templates load on demand. Already loaded
Inbox and message pages use the workspace-scoped, in-memory query cache.

### AI Posting autopilot retry costs

Each automatic refill budgets one draft attempt per missing draft in the run.
Partial results still enter stock and the next regular run can fill any deficit.
For each draft, image selection uses at most one paid web search and one
review of found candidates. If the configured mode allows fallback, there is
at most one image generation and one generated-image review. The reference
sheet can still guide generation. Each rejected image remains in the run's
cost and error report. Manual tests keep their existing retry options.

The same per-draft budget applies at 100 channels. The cap adds no idle work,
database reads, retention, or new Railway processes. It reduces external calls,
image processing and receipt writes during active refills.

An owner batch (`POST /telegram-channels/:id/ai-posting/autopilot/batch`, 1 to 10)
queues one extra autopilot run that generates exactly that many drafts in a
single model batch, even above the 150-draft stock cap, and sends one combined
report. It adds no idle work, polling or retention: the request is a field in the
channel's existing settings row and is cleared when the run's result replaces it.
At 100 channels the cost is one run per request, never a recurring task.

CRM tag edits update one workspace-scoped row and invalidate the affected
read models. Inbox facets return tag emoji from their existing grouped query.
The select measures its content locally and fetches no data on resize.
At 100 channels the edit has the same query count. Idle traffic, retention,
and Neon and Railway background work are unchanged.

Opening or paging through CRM Telegram history can download up to six new
forwarded source photos per existing request, independent of the workspace's
channel count. One hundred separate cold history reads can start at most 600
photo downloads. The per-account handle coalesces concurrent requests for the
same photo, caching at most 96 resized images capped at 3 KiB each. A failed
download leaves the sender name available and can retry on the next history
refresh. Refreshed avatars live in the existing message snapshot and share its
retention. Live updates and initial sync add zero photo requests. There are no
new idle database reads, writes, polling timers, or Railway workers.

Private Telegram bot dialogs use the existing CRM sync pages and history budget.
Bot messages use the same upsert and retention paths as other chats, and the
import skips the automatic sales-contact creation step for bots. No worker,
schedule, or per-channel query was added. The existing page cap still applies
with 100 connected Telegram channels.

Tag deletion is a workspace-scoped transaction. Assignments cascade through
their existing foreign key, and at most one workspace settings row changes.
A deleted default audience key is retained in that row. Tag-list reads only
check the settings when a default tag is absent. The toolbar adds no network
or database activity of its own.

### CRM profile photos and proofreading

Existing CRM dialog reads fetch at most 12 uncached Telegram profile photos per
page, with at most four concurrent downloads and a shared 2.4-second deadline.
Each persisted WebP is capped at 6 KiB. The account handle keeps at most 128
versions and suppresses failed downloads for five minutes. Folder refresh
batches changed images per page, and opening a conversation can repair its
avatar in the existing recent-history request. The workspace peer row supplies
the CRM list and chat header with ready-to-render bytes. No idle requests,
background schedule, per-row browser calls or database writes for unchanged
photos are added. At 100 chats, an existing uncached dialog page starts at
most 12 downloads. The existing one-time backfill still supplies verified
forwarded avatars for matching missing photos in the same workspace.

Proofreading is an explicit CRM editor action with one budgeted AI operation.
Opening the editor does not dispatch a generation request. Recovery reuses the
original operation ID. The established AI result retention applies.

### Client Telegram photos (task 9889)

`TelegramAdvertiserPhotoService` has no timer and no startup pass. The sale
list and the advertiser list hand it the clients they just returned without a
photo; clients with a photo, a manual picture or no username cost nothing. A
pass takes at most 20 clients: one advertiser read, one CRM peer read by
username (workspace-scoped, case-insensitive) and one update per copied photo.
Only clients still empty reach Telegram: one account read, then at most three
`resolvePrivatePeerReference` calls per workspace per two minutes on the CRM
runtime connection, never the publication queue; an account that does not
publish is chosen first. `telegramPhotoCheckedAt` is claimed before each call
and allows the next one after seven days; a Telegram failure returns the
claim and pauses the workspace for an hour. Process memory (at most 5000 ids)
keeps a settled client quiet for six hours, so a repeated page open adds no
query. Only one pass per workspace runs at a time. Disabled by having no
connected CRM-sync account (the CRM copy still works with the transport
closed). At 1000 photo-less clients the backlog drains three per two minutes
of actual use.

### Client channel name from the invite page (task 9940)

`TelegramInvitePageService` has no timer and uses no Telegram account. It runs
once when a person adds an invite link that is not one of the workspace's own
channels: one `GET https://t.me/+<code>` and, when the page has a real picture,
one from Telegram's file hosts. Each takes at most five seconds and 256 KB,
follows no redirect and is never retried automatically. Successful answers are
kept in process memory for ten minutes (200 invites); a later user action can
retry a failure. A process sends at most twenty page requests a minute; above
that the person types the name. The stored picture
is a webp of at most 6 KB. Nothing is logged: the address is the invite.

### Regional client channels

Only an explicit bulk-channel check starts Telegram reads, without joining channels.
The preview service admits at most one identity read at once and spaces reads by
at least one second. A FloodWait stops further reads until its deadline; the
interface shows the pause and requires the person to continue. One hundred links
need at most one hundred reads. Server-owned draft entries hold the result until
confirmation; drafts expire after a day (extended past a longer FloodWait), and expired drafts for a client are removed
when another draft is created. Verification status is kept on the grid entry.
There is no polling or background retry.
Finalization reads existing links once and batches newly created channels, links,
and grid entries. A PostgreSQL regression caps database queries for 100 new
channels; restoring an existing archived or loose link reuses its existing
per-link validation and write path.
The client-channel window performs one compact grid read, shared by its capability
check and grid list; a 404 keeps the existing channel controls available during rollout.

### CRM conversation history deletion

Deletion uses the connected Telegram account and runs only after explicit
confirmation. One peer snapshot defines the message boundary. Telegram may
return several batches for large histories. A result check reads the same
boundary and never repeats the deletion. CRM stores a single watermark per
deleted conversation and keeps outgoing idempotency proofs with the bodies
scrubbed. Incoming batches reuse their existing conversation row lock to
ignore delayed deleted history. The feature adds no idle calls or timers.

CRM video opens on a user click with an HTTP-only capability scoped to one
message. Every stream rechecks conversation and media access. Range reads use
256 KiB Telegram chunks and backpressure, with two concurrent video transfers
per process and abort on disconnect. There is no media prefetch, polling,
database blob, or background transcoding job. At 100 chats this adds zero
idle work and reads media only for active playback or downloads.

### Campaign invite-link reconciliation

The existing channel synchronization now reconciles every active campaign link
by its exact Telegram URL, including links absent from the administrator's
catalog. It uses the selected account first, then connected workspace accounts
only when the observation is incomplete. Candidate discovery is lazy and shared
within the channel run. A failed live pending lookup does not replace the last
confirmed count with stale export metadata. Catalog observations are not written
for tracked links; their exact observations use the existing snapshot retention.
Campaign windows remain due at most once per 24 hours, grouped by campaign;
partial results from unrelated channel sections no longer block them.

No new timers, polling, tables, connections at idle, or retention policies.
For 2 or 100 channels with no tracked links, no additional Telegram calls.
For L active links and A connected accounts, a run attempts L exact lookups in
the normal case (rather than the previous ceiling of 12 per channel), at most
L × A on access failure, sequentially. With one tracked link per channel this
is 2 or 100 normal lookups; additional calls are proportional to actual tracked
links, not catalog size. Failed observations preserve counts and mark freshness;
unchanged-state flag updates are conditional. Existing observation timestamps
and snapshot change detection are retained. No production CPU/RAM/network
measurement has yet been made.

### Mutual-promotion invite reconciliation

Cross-promotion JSON targets (including completed promotions) and legacy folder
participants now participate in the existing exact-link reconciliation rather
than relying on an incomplete Telegram admin catalog. One workspace-scoped
query discovers target channels at the existing scheduled full sync; the
channel-specific lookup uses the existing targets GIN index. Duplicate link IDs
are deduplicated. With L distinct nonrevoked promotion links across 100
channels, the normal case adds at most L exact Telegram reads in the existing
sync, and at most L × A for A connected account fallback attempts. Links shared
with campaigns are read once. No new polling, timers, connection pools or
retention policies are introduced. Per-page request peaks use one grouped,
workspace-scoped indexed snapshot read for the displayed links, not a history
download or per-card HTTP request. An absent observation is shown as unknown.
Peak is the highest actual pending count observed for the link and not a
historical estimate; if a link is reused, its lifetime result is not attributed
to a specific placement. Current link counters are shown separately from the
existing placement-boundary deltas. Existing snapshots and freshness semantics
are retained. Production CPU, RAM and network impact has not yet been measured.

### Dashboard period comparisons and reach

The existing workspace post-metrics task (120-minute default interval, user-configured)
now preserves unchanged measurements when an actual post reaches a 24/48/72-hour
age window (and the pre-existing 168-hour performance window). No additional
timer or idle task is installed. The ordinary recent-post request is unchanged;
a narrow indexed search per synced channel finds older due posts outside that
request, excludes already observed age points, and only requests known missing
message IDs (100 per RPC, at most 1,000 eligible rows/channel/run). A Telegram
failure leaves the age point unknown; ordinary metrics continue to persist.
Mature historical reach is read only from genuine observations within 2/4/6-hour
tolerance; lifetime counters do not fill missing measurements. Existing
TelegramPostMetricSnapshot retention and deletion semantics are unchanged,
with at most four additional unchanged-counter snapshots per post across its
first seven days. Existing AI performance rows include the measured 48-hour
point as well, with bounded lazy version recomputation.

For N=2/100/1,000 eligible channels at the default cadence there are 12 existing
sync iterations/channel/day (24/1,200/12,000); added indexed due searches have
the same bound, while channels where all due posts fit the recent request incur
zero additional Telegram calls. Additional network calls are proportional to
missing age observations in already-known posts, not idle channels. With no
eligible workspace/channel, the existing automatic scheduler stays disarmed.
There is no new job, pool, heartbeat, history table or broad frontend refetch.
Production CPU/RAM/network measurements are pending deployment.

Dashboard reads three disjoint equal-day periods, each with workspace-filtered
native Telegram follower graph and indexed age-snapshot aggregates. The
overall reach is the post-weighted mean for measured posts; missing age points
stay unknown. Gross departures use native Left counts without subtracting
admissions and require complete closed-day coverage; remaining replenishment
cost uses max(0, Left - Joined) times the currently saved request price. A
future date or current unfinished Telegram day cannot create fake observations.
Sold deals are counted once by creation date and confirmed/completed status;
the average check is the historically valued agreed placement amount, not an
average of different currencies. Repeat clients are distinct known CRM IDs.
The historical theory uses only existing subscriber boundaries (within 48h)
and measured invite-link joined-counter changes (not pending changes), which
are observed lower bounds when simultaneous changes cancel between samples.
Historical monthly rows are bounded to the latest twelve observed months.
The link attribution classification is prepared once and batched across all
periods, restricting source calculations to bot and VP links. Existing dashboard
headline uses the existing canonical summary computation but omits unrelated
insight aggregates and projects only the three retained headline indicators.

For ongoing date ranges, prior periods are clipped to the same elapsed clock
time and anchored at the original period's start (calendar month starts for
the month preset). Historical reach uses genuine matured observations for posts published in
the comparable cohort, even when the measurement occurs after that cohort ends;
current immature ages remain unknown. Native daily departure totals exclude
incomplete days in every period. Overall departure/replenishment subtotals show
measured-channel coverage and incomplete totals do not claim comparable deltas. The cohort table includes postcard and other owned channels; source
totals are null if one eligible link lacks a comparable observation. A
selected theory's date-range-only read skips monthly history entirely.

Dashboard theory tests store only one small workspace-scoped record per
explicit experiment (start and one atomic completion), no auto-seeding, no
timer or history copy. Opening Dashboard has one compact headline query, one
comparison query and one theory list. Selecting a different experiment date
range uses the date-range-only evidence endpoint and its existing cache, without
reloading monthly history; finance/channel mutations invalidate the existing
dashboard summary key family. No idle polling or gallery-wide refetch is
introduced. Client promo classification is indexed and does not require new
background work; removed create/edit invite validation eliminates one lookup
per submission. Existing snapshot retention is unchanged.

## Overdue publication report (R89)

`telegram.managed_posts.overdue_alert` is a due-driven task, not an interval
poll. Its next wake is `min(scheduledAt + 10 min)` over unreported, unpublished
posts of non-test channels with a linked owner group (partial use of the
`(status, scheduledAt)` index), or the retry time of a refused report. With no
such post it does not wake and issues no query. A post under a live delivery
claim is due when the claim ends; a parked post (claim without end) is not due
at all (task 9551). The deadline costs three bounded reads (the claimed-post read returns only posts being delivered). It is rearmed after
each `publish_due` / `reconcile_due` run. One wake per post that missed its time (a
normal post wakes it once, finds nothing, and the next due is recomputed). It
reads stored states only: no Telegram call, no write to posts. Writes happen
only when a report is sent (one row per post, reserved before the send and
confirmed after), at most 50 posts and 30 s per pass, 10 s per send. The
100-channel estimate is bounded by posts per day, not by channels, and an
unchanged state writes nothing. Retention: rows cascade with their post.

### Publication calendar VP views

The calendar reuses stored post observations for the displayed VP placements.
One workspace-scoped managed-post batch and one workspace-scoped Telegram-post
batch are issued only when linked placements exist; there are no per-tile HTTP
requests, writes, Telegram calls, timers, or retention changes. At 100 channels
the query count remains at most two, with at most 500 managed IDs and 1,000
message keys in the respective reads. If either budget is exceeded, all view
counts in the response are hidden rather than showing an incomplete sum.
The existing 250-plan read still bounds the plan count, not JSON size. Missing observations
remain absent; album messages use their maximum and distinct observed
placements are summed. Idle Neon and Railway baselines are unchanged;
production resource measurements are pending.

## ChatGPT subscription runs (Codex CLI)

- One `codex` process per workspace account, started only for a posting request;
  no idle process, startup work or periodic timer.
- The database lease is polled every 2 s only while another API process holds
  the same account, for example during a deploy. Waiting ends after 25 minutes.
- A plan limit pauses the account for 30 minutes, so a batch does not start the
  CLI again for every request.
- The CLI adds about 414 MB to the root image and runs outside the API heap.
- Provider messages are classified and dropped: nothing from the CLI is logged.

### Account valuation (10082)

Only an explicit current account valuation with a missing or stale conversion
path requests the EUR table. Cards and totals share one provider request per
API process for three minutes, including failures and absent quotes. The fetch
times out after 2.5 seconds. Only requested currencies are persisted, with
overlapping writes shared by currency. No timer runs while idle.
The shared table expires at UTC midnight. Quotes use the UTC day on which the provider request started.

### AI Posting paid editorial review guards

Each paid editorial text review adds one workspace-and-channel-scoped indexed
lookup under the existing admission lock. It stores one text fingerprint on the
existing operation row; operations retain their existing 90-day cleanup. The
24-hour duplicate window needs no timer or idle query. For 100 channels with R
paid editorial checks each per day, the extra load is at most 100 × R indexed
reads per day and no additional rows. Channel daily limits reuse the existing
budget buckets and reservations. Subscription requests remain uncharged.
Production resource measurements are pending.

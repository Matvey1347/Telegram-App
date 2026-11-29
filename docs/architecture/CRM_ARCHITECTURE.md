# Contact-centered Telegram CRM architecture

## Scope

This document defines the Stage 1 persistence, contract, authorization, and
the Stage 2 multi-account MTProto CRM runtime and Inbox use cases, the Stage 3
Contact-centered web application, and the Stage 5 operations Notification
Center and Web Push integration. The CRM runtime also serves the client
status board and the operator-confirmed batch follow-up.

The existing Ad Sales product remains intact. `TelegramAdvertiser` is the
physical backing record for a CRM Contact, and `TelegramAdSale` remains the
only Deal. Placements, payments, pricing, availability, calendar, and analytics
continue to use the existing Ad Sales models and use cases.

```text
Workspace
├── Members (WorkspaceMember)
├── MTProto Accounts (TelegramUserAccountIntegration)
└── CRM
    ├── Contacts (backed by TelegramAdvertiser)
    │   ├── Deals (TelegramAdSale)
    │   ├── Tasks / Activities / Notes
    │   └── Conversations
    ├── Telegram Peers (TelegramCrmPeer)
    └── Conversations
        └── Messages
```

Member ownership of a Contact and administrative assignment of an MTProto
account are independent. Multiple Members may use the same account when RBAC
allows it. A Conversation always keeps the account with which it was created.

## Domain and dependency boundaries

`apps/api/src/domains/telegram/telegram-crm` owns Contact-centered use cases,
Telegram peer identity, Conversation/Message persistence, CRM settings, account
and account capability policy.

Ad Sales owns Deal creation and mutation. CRM reads compact Deal summaries
directly through workspace-scoped Prisma projections and never injects the
large `TelegramAdSalesService`. Ad Sales may call narrow CRM Contact providers;
CRM does not import Ad Sales implementation. Telegram protocol behavior stays
under `apps/api/src/telegram/shared`.

Legacy `/telegram-ad-sales/advertisers*` and CRM task routes remain compatible,
but a focused facade applies the same Contact view-own/view-any and
edit-own/edit-any policy before delegating to the existing Ad Sales use cases.

## Contact-centered web application

`/ad-sales` is the CRM Contacts entry point while the existing Sales, Calendar,
and Analytics routes continue to render their established Ad Sales use cases.
`/ad-sales/clients` remains a compatible Contacts alias. Contact and
account-specific Conversation identifiers are encoded in stable nested routes,
so a reload never merges account threads or loses the selected context.

The web read path uses compact Contact, Inbox, Conversation, unread, and
cursor-paginated Message models. Full Message history is never embedded in a
Contact or collection response. Contact detail collections stay bounded and
the existing Ad Sales endpoints remain authoritative for full Deal, placement,
payment, pricing, availability, publication, calendar, and analytics behavior.

CRM React Query state uses its own workspace-scoped, non-persisted key family.
Realtime events patch the affected Message, Conversation, Contact, Inbox, or
unread cache; there is no API polling or root-wide CRM invalidation. After a
bounded stream reconnect, only the active surface is revalidated.

### Client status board and follow-up

The client board and Inbox derive status from the same manual status, latest
inbound and outbound timestamps and Telegram scheduled queue. A refusal takes
precedence, followed by scheduled messages and manual review. Any linked
client with no newer reply moves to unanswered after 72 hours from the later
of the last outbound message and the manual move. Clients without a qualifying
status appear in the first, unclassified column. Unread is an independent Inbox
filter. Inbox facets count each client once across conversations and provide the
next due classification time for a single browser refresh while Inbox is open.
The Board computes the same transition for its loaded contacts.
The batch follow-up lists eligible contacts in cursor order and rechecks the
latest outbound timestamp, reply, permissions, and scheduled queue at send
time. It uses the existing CRM send intent with a stable key per unanswered
outbound. Sending requires operator confirmation and runs while the operator's
tab stays open.

A manual sync in CRM settings checks existing Telegram schedules after
importing conversations. Schedule history is read only for linked private
conversations, in pages of 12, with one MTProto call per conversation.
Unchanged snapshots incur no writes. Revision checks preserve concurrent live
changes. Telegram queue events subsequently update those conversation records.
A confirmed send restores the in-progress status for eligible clients.
Cancellation removes a queue entry without changing the manual status.
CRM contact tags are local. The migration copies existing external and internal
memberships. Users can assign, remove or create local tags with a color and
Unicode icon. Subsequent Telegram folder syncs do not rewrite local assignments.

CRM settings exposes a separate history repair action. It snapshots accessible
conversation identifiers, then reimports history sequentially in pages of up to
100 through the normal account runtime. Stable Telegram message identity, edit
checks and deletion markers preserve links and suppress duplicate inserts.
The operation can stop between requests and reports added, updated, scanned
and failed counts. Valid Telegram album identifiers group adjacent media while
retaining individual message actions. URL buttons and disclosed forward sources
are displayed from MTProto data. Telegram can strip buttons from a forward or
hide the author, and the CRM cannot reconstruct those details reliably.

### Inbox latency

Inbox starts the conversation and first message page together. Cached thread
pages stay in workspace-scoped browser memory for up to ten minutes when idle.
A successful Telegram history reconciliation suppresses repeated reconciliation
of the same conversation for five minutes. Reconnect uses the existing
authorized SSE stream. Read receipts advance the cached outbound watermark
directly. Typing and presence use the same stream, with no persistent activity
records, no writes for activity-only batches, and the existing visibility
checks. Activity is published only when the CRM stream has subscribers.

Opted-in photo previews download at most two visible images at a time. File,
audio, and video downloads use the authorized on-demand path. These changes
add no idle DB or provider polling. At 100 linked conversations, a manual
schedule scan performs 100 MTProto history reads. The number of managed
Telegram channels does not affect the scan. Typical runtime costs depend on
activity event batches and media viewed, with no AI calls or added runtime
service.

### Workspace CRM export for AI

The Clients toolbar action requests `GET /telegram-crm/workspace-export`
and copies the response as plain text. If clipboard access fails, the
browser downloads the same text. The document starts with a Russian guide
for reviewing unanswered chats and overdue follow-ups. The browser checks
the final record before copying.

A development API connected to a loopback PostgreSQL snapshot serves this
read directly, including when the CRM runtime proxy is configured. The
export uses the same workspace and ownership checks on the local snapshot.

The export reads active and archived Contacts in the active workspace under
the ordinary CRM ownership policy, independent of list filters and pagination.
CRM view-any access includes conversations without a Contact, and view-own
access limits Conversations to owned Contacts. Deals also obey the independent
Sales view and assignment policy. Conversation and Deal records carry Contact
IDs. Protected and deleted Messages contribute timestamps and status.
Attachment metadata describes stored files.

Each click issues one HTTP request with `Cache-Control: private, no-store`.
The API streams Contacts, Deals, and Conversations in batches of 50 and
Messages in batches of 500. Message reads share each Conversation batch.
Work scales with the workspace's actual CRM records and placements, including
when it has 100 channels. CPU, memory, and egress accrue during the request.
There are no idle reads, writes, jobs, Telegram calls, AI calls, or server-side
export retention.

Manual Message composition replies
through the Conversation's fixed MTProto account, uses an idempotency key for
optimistic reconciliation and retry, and becomes read-only when permission or
account capability is missing. Starting a new Conversation is the only place
where the workspace default CRM sender may be consulted.

## Contact and stage

There is no second Contact table. `TelegramAdvertiser` remains the persistence
entity while new API contracts use `CrmContact` naming.

The single authoritative Contact stage is:

```text
NEW → LEAD → QUALIFIED → FOLLOW_UP → CUSTOMER
                                  ↘ LOST
Any stage                         → ARCHIVED
```

An active Deal is not a Contact stage. It is derived from `TelegramAdSale`.
Legacy advertiser `status` and `lifecycleStage` response fields may be produced
as compatibility projections, but they are not persisted and legacy mutations
must translate to the one Contact stage.

The migration deterministically maps archived, lost/blocked/churned, customer,
qualified, reactivation/inactive, contacted/active, and remaining records to
the new stage before removing the two legacy columns.

## Telegram identity

`TelegramCrmPeer` is a pre-Contact identity and may exist without a Contact.
Its unique identity is `(workspaceId, telegramUserId)`. Username and profile
fields are mutable attributes; a username change updates the same Peer.

Existing stable Telegram user IDs are backfilled. If one ID is already linked
to multiple legacy Contacts, the Peer is left unattached rather than silently
merging customer records. Username-only legacy records do not create Peers.

One Peer may have Conversations through multiple MTProto accounts. The unique
Conversation key is `(workspaceId, telegramCrmPeerId, mtprotoAccountId)`.

## Conversation and Message foundation

A Conversation stores its fixed MTProto account, private Telegram dialog
identifier, optional Contact, last inbound/outbound/message timestamps, unread
and read checkpoints, active/archive state, and incremental/recovery metadata.
The default CRM sender is consulted only when creating a new Conversation.

A Message stores the Telegram message ID, fixed Conversation/account identity,
direction, origin, optional Member attribution, text and minimal
content metadata, timestamps, and read/delivery state. Historical messages
found outside CRM use `TELEGRAM_SYNC` with no invented Member. Raw Telegram
update payloads are not persisted.

Messages are unique by `(conversationId, telegramMessageId)` and ordered with
the `(conversationId, sentAt, id)` index. Conversation collections never include
unbounded Message history.

Each Conversation also persists inbound and outbound Message counts. The
counters are incremented only when the corresponding unique Message insert
succeeds, and sync may reconcile them in a bounded batch without writing
unchanged values. The migration backfills them with one grouped Message scan.
They describe persisted history and are exposed as complete only when
`historyExhausted=true`; partial imports must not present them as lifetime
totals.

Contact collections derive one compact reply summary without joining or
counting Message rows. `NONE` means that no inbound reply currently requires
attention (including when the newest Message is outbound). A sole inbound
Message with no outbound history is `FIRST_INBOUND_READ` or
`FIRST_INBOUND_UNREAD`; a newest inbound Message in an established
Conversation is `CONVERSATION_UNANSWERED_READ` or
`CONVERSATION_UNANSWERED_UNREAD`. Telegram unread state selects the read/unread
variant. Multiple account Conversations are reduced deterministically from
their newest relevant Message while their persisted counts are summed. The
first-message variants require exhausted history; an incomplete one-row import
is treated as an established/unknown Conversation and never falsely claims to
be the first Message.

`TelegramAdvertiser.replyAlertMutedAt` is the Contact-level acknowledgement for
cases where no reply is intentionally required. Muting preserves the status,
counters, unread state, and Message history and suppresses only the card's
urgency treatment. A later explicit unmute clears the timestamp; receiving a
Message does not create background work merely to toggle the preference.

## MTProto account capabilities and sync state

Each `TelegramUserAccountIntegration` has independent capabilities:

- `crmSyncEnabled`: private dialog/message synchronization;
- `crmSendEnabled`: manual or eligible CRM message sending;
- `mtprotoPublishingEnabled`: channel publication through MTProto.

CRM flags default to false. Existing MTProto publication behavior is preserved
with `mtprotoPublishingEnabled=true`. System Bot and all Bot API advertising
publication paths are independent and do not consult these flags.

`defaultCrmSenderAccountId` is workspace CRM configuration. It must resolve to
an account in the same workspace that is active, connected, session-backed,
and CRM-send enabled. Existing Conversations never switch to that account.

Sync state is one optional row per account. A missing row means `NOT_STARTED`.
Initial import, incremental checkpoint, recovery checkpoint, current error/state,
and last meaningful sync timestamp are stored without heartbeat state. A future
sync implementation must update a checkpoint only when it advances and suppress
unchanged profile, success, and checkpoint writes.

## Authorization

The `adSales.crm` feature preserves `view` as CRM access and adds explicit
view-own, view-any, and manual-send permissions. Edit-own
and edit-any continue to scope mutations by `TelegramAdvertiser.ownerMemberId`.
The backend is authoritative; frontend permission checks are presentation only.
The rule also covers the legacy advertiser, contact-detail, activity/note, and
CRM task endpoints; requested Contact owners are validated in the workspace.

Deal/payment authorization remains in the existing Ad Sales permissions.

## Customer messaging boundary

Customer-facing CRM automation is not part of the product. Creating, promoting,
merging, or changing a Contact or Deal never schedules or sends a Telegram
message. There is no customer-automation opt-in, template, execution queue,
background task, or automation-management permission.

Outbound customer messages are sent only through the explicit Manual Message
workflow by a Member with `adSales.crm.sendManualMessages`. Manual sending
continues to use the selected workspace, an enabled MTProto sender account, an
idempotency key, and the existing Message/audit path.

## Operations notifications and Web Push

Stage 5 adds a minimal generic operations notification boundary under
`domains/operations/notifications`. CRM owns the decision and presentation
facts for CRM events; the operations module owns workspace/member-scoped
persistence, unread state, preferences, subscriptions, Web Push transport,
realtime delivery, and retention. It does not import CRM, Ad Sales, Telegram
protocol implementations, Scheduled Tasks, or the Telegram System Bot. A
neutral process-local wake bridge in `common` lets persisted due-work owners
re-arm the shared one-shot scheduler without either domain importing the other.

The existing `ScheduledTaskNotificationsService` and
`TelegramSystemBotNotificationsService` remain the independent operational-run
to System Bot path. Notification Center records do not replace their settings,
subscriptions, delivery, or history.

Each Notification stores one recipient Member, a machine type and priority,
copy key, minimal scalar metadata, a same-origin relative target, read state,
source idempotency key, publication time, and expiry. It never serializes a
Contact, Conversation, Deal, Message, or Telegram update payload. Center unread
is separate from Conversation/CRM unread.

For CRM inbound Messages, Notifications expose an optional typed presentation
containing only the Conversation/Contact identifiers, sender name, sender
avatar URL, and grouped Message count. There is at most one active unread CRM
Message group per recipient and Conversation. A subsequent inbound Message
updates that compact group after its Message insert commits rather than adding
another visible row; other notification types remain independent.

Telegram read checkpoints are authoritative for CRM Message groups. When sync
observes that the inbound Messages have been read in Telegram, it removes the
corresponding active group and emits the existing narrow invalidation event.
This cleanup is part of meaningful read-state synchronization, not a poll or a
periodic notification scan. Initial/history imports still do not manufacture
Notification groups.

The supported types are `CRM_MESSAGE_RECEIVED`, `CRM_FOLLOW_UP_DUE`, and
`CRM_PLACEMENT_FAILURE`. Priority is deterministic:
an unclassified Inbox peer is `LOW`; a qualified Contact, active important Deal,
or overdue high/urgent action is `HIGH`; other Contact activity is `NORMAL`. No
AI participates in classification.

Recipient resolution is deterministic and fail closed: an eligible Contact
owner, then an eligible active Deal assignee, then the workspace Owner, then the
earliest eligible view-any Member by `(createdAt, id)`. Membership existence is
the current active-membership definition; `isHidden` is presentation-only.
Every recipient must retain both Notification Center permission and the source
CRM permission. API reads and mutations derive the current Member from the
authenticated workspace context and scope by both `workspaceId` and
`recipientMemberId`. Contact-backed projections also store an opaque visibility
resource key. Projection reads take a Contact row lock, and a Contact ownership
change atomically removes published previews, transfers only pending rows to
the newly resolved recipient, and invalidates the old recipient's in-memory web
cache after commit. This prevents stale owner access without teaching the
generic operations module about CRM models.

The live incoming path is:

```text
fresh live inbound Telegram Message
  -> Message + Conversation/Contact compacts
  -> CRM notification projection in the same transaction
  -> committed Notification
  -> narrow Notification realtime event
  -> optional best-effort Web Push to enabled User devices
```

The notification uniqueness key includes workspace, recipient, type, and a
stable source key. `CRM_MESSAGE_RECEIVED` uses the Conversation key so unread
Messages from one client coalesce into one row; other notification types keep
their domain event key. Only rows returned by the conflict-safe write are
dispatched after commit. Snapshot import, lazy history, edits, outbound and
manual Messages create no incoming notification. A duplicate Telegram update
therefore produces one Message, one active Notification group, and at most one
logical push attempt per active device.

Web Push subscriptions are User/device-owned because browser endpoints are not
workspace identities. Endpoint uniqueness is global and can never silently
transfer a device to another User. Delivery preference is stored separately per
WorkspaceMember, so turning Push off in one workspace does not delete or disable
the User's browser endpoint for other workspaces. A transaction-scoped User
lock enforces at most five active devices even under concurrent registration.
The VAPID key set is atomic: all values are present and
valid, or Push is disabled. Permission is requested only by an explicit browser
action.

Minimal Push delivery is best-effort and at-most-once. The Notification is the
durable source of truth; an atomic `pushAttemptedAt` claim prevents duplicate
egress after duplicate updates or concurrent dispatch. An ambiguous HTTP
timeout is not retried. `404`/`410` disables the stale endpoint; other provider
failures do not create health checks, recurring retry work, or success logs.
Subscription loading precedes the claim, so a User with no active device does
not consume an attempt. Fanout is capped by one service-wide eight-request
semaphore, including concurrent MTProto batches; stale endpoints are collected
and disabled in one bounded write per dispatch.
The service worker uses the Notification id as its display tag and handles only
`push` and `notificationclick` events—no cache refresh, heartbeat, periodic sync,
or keepalive.

Center and Push use the same stored relative deep link. Contact messages target
the exact Contact and Conversation; Inbox messages target the exact unassigned
thread. The URL includes workspace context. Before a target surface mounts, the
web workspace navigation gate verifies membership, clears the previous
workspace's non-persisted query/realtime state, and switches the workspace. The
backend remains authoritative when permissions or target ownership changed.

Follow-up notifications are materialized only by a fresh task create/reschedule
mutation and use a task-and-due occurrence key; existing overdue tasks are never
backfilled. At due publication, a narrow CRM-owned resolver reloads the current
Contact owner, active Deal assignees, eligible workspace fallback, and RBAC
before the generic operations service publishes or pushes the row. Fresh
placement `MISSED` transitions create at most one internal notification.
Internal notifications never create customer Messages.

Scheduled publication and 90-to-91-day UTC-bucketed expiry reuse the persisted one-shot due
scheduler. With no unpublished or expiring Notification, there is no recurring
notification query, write, timer per entity, Push request, or new service. Due
work uses bounded indexed batches. Expiry wakeups are coalesced once per daily
bucket in each process, and retention deletes Notification history only—never
CRM Messages.

## Multi-account MTProto runtime

There is no process-wide master Telegram account. Every active, connected,
session-backed account with `crmSyncEnabled=true` may own exactly one live
client in one API process. A Conversation retains its fixed account for sync,
read state, history, and sending; the workspace default is used only to create
a new Conversation.

The process manager performs one bounded startup query. Thereafter it reacts to
in-process wake notifications from capability, account, login, and removal
changes. It performs no database or Telegram polling, cron, or heartbeat and
stops a client when the account becomes ineligible. Reconnect uses bounded
backoff, and every account has a serialized update queue so overlapping GramJS
callbacks cannot reorder checkpoint work. A send-only client created for an
account with sync disabled is transient and is closed after the request.

The process-local ownership model assumes one API replica. More replicas would
require an explicit ownership/lease design; the Stage 2 runtime does not wake
Neon with advisory-lock polling.

## Import, incremental sync, and recovery

Initial import is an explicit, bounded command. It scans Telegram dialogs in
bounded pages and accepts private user and bot dialogs. Groups, channels, self,
deleted users, Telegram support/system identities, and service messages are
excluded. Import creates or updates the canonical workspace Peer and the
account-specific Conversation. For the selected CRM source flow it links a
unique normalized username to the existing Contact. The flow can create a
Contact for a human peer; importing bot history alone creates no sales Contact.
The first sync fetches 51 recent Messages only for Conversations without a persisted
history cursor; four Telegram requests may run concurrently and at most 20
Conversation histories share one database transaction. The chat then serves
50-row pages from Neon and shows `Load older` only when the stored 51st row
proves that older history exists. Later daily syncs reuse the persisted cursor
instead of downloading that page again.

Telegram access hashes are account-scoped and therefore live on Conversation,
not on the workspace Peer. Numeric Telegram message IDs are stored beside the
wire identifier for ordering and read ranges. New messages, edits, read updates,
new dialogs, and peer metadata flow through one normalized adapter and a batch
store. A replay creates no duplicate Messages, does not increment unread twice,
and does not downgrade a manually sent Message to sync attribution.

Opening a chat can reconcile its recent history. If the response reports zero
inserts and zero updates, the client retains its cached pages and older-history
cursor. A changed response revalidates the thread through its workspace-scoped
query key. Realtime notifications continue to reconcile concurrent changes.

The CRM adapter resolves forward links and formats dates for the CRM locale.
Shared Chat UI receives those presentation values and action capabilities
alongside the message data.

GramJS `catchUp()` is not used as a recovery guarantee. The runtime explicitly
runs bounded `updates.GetDifference` slices from the stored account checkpoint.
A checkpoint advances only after its database batch succeeds, and unchanged
profiles, status, and checkpoints do not produce writes.
`DifferenceTooLong` clears the incremental checkpoint and resets the bounded
initial-import cursor; recovery then requires the same explicit initial-sync
command instead of silently treating an incomplete slice as current.

## Inbox, promotion, and merge

The Inbox is a compact workspace-scoped read model over private Conversations
and Peers. It supports Lead, Qualified, Follow-up, Customer, Ignore, and Archive
actions without requiring a Contact at import time, and orders Peers by their
latest Conversation activity. Promoting a Peer atomically claims one Contact,
initializes its compact message signals, and attaches every Conversation for
that canonical Peer.

Manual Contact merge is one transaction. It moves Telegram Peers,
Conversations, Deals, tasks, activities, notes, tags, contact methods,
preferences, and internal advertiser-rule references before removing the source
Contact. Conflicts are resolved explicitly; merge must not discard customer
history.

## Manual messages, read state, and realtime events

Manual CRM sending requires the manual-send permission, a fixed Conversation
account that is active, connected, session-backed, and `crmSendEnabled`, plus a
non-empty client idempotency key. The key reserves one Message per Conversation
and derives the stable MTProto `randomId`, so retries and a simultaneous live
echo converge on one manually attributed Message.

Mark-read uses the Conversation's fixed account and numeric Telegram message
range. Conversation unread state and compact Contact last-inbound/last-outbound
signals are updated with the same persisted batch.

The event stream is authenticated, workspace-scoped, and process-local. Events
are emitted only after commit and use the stable names `message.received`,
`message.sent`, `conversation.unreadChanged`, `readChanged`, `contact.updated`,
and `inbox.updated`. There is no event table, replay log, heartbeat, or polling;
clients refetch authoritative read models after reconnect.

## Runtime cost and scaling

Stage 1 added no recurring runtime work. Stage 2 adds one persistent GramJS
client only for each eligible sync account, one bounded startup query, and
event-driven account rechecks. Idle database reads/writes remain zero after
startup. There is no per-Contact or per-Conversation worker, queue service,
Redis, telemetry writer, cron, or heartbeat.

GramJS itself maintains each live connection with an approximately nine-second
ping and a state request about every 30 minutes. That is roughly 9,600 pings and
at most 48 state requests per account/day: about 96,000/480 for 10 accounts and
960,000/4,800 for 100 accounts. This is Telegram network traffic and Railway
socket/CPU/RAM load, not Neon activity. Connect and difference recovery have
global concurrency caps, queues are bounded, and overflow is surfaced instead
of silently dropping accounts or updates.

Peers grow with stable Telegram identities, Conversations with actual
peer/account pairs, and Messages only with imported or sent product history.
Dialog/history/difference pages and database batches are bounded; each touched
Conversation is updated once per batch and each account checkpoint only when it
changes. Stored rows never imply recurring work, and raw Telegram payloads or
process-local events are not retained.

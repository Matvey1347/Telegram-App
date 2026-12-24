# Frontend cache efficiency

This is the required standard for production React Query changes. It complements
the workload and polling rules in [runtime-cost-efficiency.md](runtime-cost-efficiency.md).

## Mutation rule

When a mutation returns a known authoritative entity, reconcile that entity into
the relevant list/detail cache. Do not refetch a whole collection merely to
display the response already received.

## Invalidation rule

Invalidate only state that actually changed and cannot be reliably derived from
the mutation response. Patch a known entity and narrowly invalidate server
derived totals, analytics, calendar ranges, or other purpose-built read models.

## Query keys

Each domain owns structurally distinct `all`, `list`, `detail`, `select`, and
aggregate key families. Never use a root prefix as a convenient list key.

## Optimistic updates

Use them only for deterministic interactions such as toggles and simple edits:
cancel relevant in-flight requests, snapshot, patch, reconcile the successful
server response, and restore the snapshot on failure. Serialize controls or
otherwise guard against stale out-of-order responses.

## External and bulk operations

Telegram sync, imports with unknown side effects, reconciliation, and bulk or
complex financial operations may refetch. Their invalidation must still be
narrow: affected detail, analytics, posts, calendar range, or derived aggregate
only—not an entire application or unrelated workspace domain.

## Consumer Finance shell

The authenticated startup read returns profile preferences, account balances,
and categories. Transaction history and obligations use separate query keys
and load after the shell renders. Ordinary transaction mutations reconcile the
returned transaction and affected account balance in those caches; they do not
refetch startup, debts, recurring payments, and investments. Explicit refresh
and complex financial operations may reconcile the wider snapshot.

A restored authenticated startup snapshot may seed the cache. Dependent
requests wait for the startup request from the current mount. A page response
merges into the current collection only while its requested cursor is current.
Retain accumulated rows when upserting a transfer, since the cursor belongs to
the whole loaded collection.

## Internal Finance display currency

The page header’s display currency preference is saved per browser user and workspace. It starts at
the workspace accounting currency. Changing it recomputes read-only amounts
from cached native balances and the shared latest rates. Read-only rows
in the transaction list show the server valuation above the original amount when
currencies differ. The list key includes the display currency. The server values
one page at the transaction dates with a single rate batch and marks any missing
rate on the original amount. The Accounts total is shown in the selected currency.
Account and transaction forms use their original currencies. The display preference
is browser-local. Dashboard and Members
present one currency per amount, using the selected currency throughout. Member
salary inputs convert to the workspace accounting currency before submission.

Advertising results include the selected display currency in the campaign
page query key. The server values the page with one batch of dated rates,
including CPA and KPI thresholds. The original amount is shown with a rate
warning if spend cannot be valued on its date.

Deal details and the publication calendar include the selected display currency
in their read keys. Both use the deal's creation date and persisted historical
rates for agreed prices. Calendar events reuse one rate batch for the range and
one valuation per deal. Deal edits invalidate the cached currency variants.

The deals list and CRM contact cards also key their monetary reads by display
currency. Paid totals value active payments on their payment date in one batch
per result page. Rates missing from a batch preserve the affected native
subtotal and carry a warning. A raw edit response does not replace converted
list cells; its affected currency variants are refetched.

The Clients table and CRM inbox purchase history use the same dated payment
valuation. Each purchase page and its first-page lifetime total group payments
before loading their historical rates. A currency switch uses a separate cache
entry for the selected contact. Payment edits invalidate the contact's currency
variants. When a historical read exceeds its group limit, the response keeps
the native subtotals and marks the ones that could not be valued.

The dashboard headline and comparison keys include the display currency.
The server reads stored rates for their display totals. The comparison price
editor continues to submit the workspace accounting currency.

The Accounts total reads all visible accounts for the selected tab, independent
of card pagination. One compact account read and up to three grouped ledger
reads return one balance per native currency. Account and ledger mutations
invalidate the aggregate with the existing accounts query family. There are
no recurring jobs, writes, or channel-dependent reads (including at 100 channels).

## CRM chat history

The open thread shows cached messages while reconciling up to 100 recent
Telegram messages. A successful check is reused for 30 minutes while its query
cache is retained. A response with no inserts or updates causes zero history
page refetches. Preserve cached items and their oldest cursor in that case.
An HTTP send error only updates the optimistic entry. A known realtime receipt
remains authoritative for the same conversation and idempotency key.
Opening the inbox alone does not import history. Scrolling
back requests older Telegram messages when it reaches an unverified cursor.
There is no background polling or per-channel work.

## Server jobs

One provider follows the signed-in user's durable server jobs
(`docs/architecture/SERVER_JOBS.md`). It reads the list when the shell loads
and on a return to the tab more than 30 seconds after the previous read, and
polls a job only while that job is unfinished and the tab is visible, at the
interval the server returns. With no unfinished job there is no request and no
timer. Of two answers about one job the one with the later `updatedAt` stays
in the cache. When a job ends, the provider acknowledges it and then
invalidates only the query keys its kind names, bypassing the server response
cache. Sections use `useWorkspaceJob` and never poll or store jobs themselves.

## Anti-patterns

Do not add `onSuccess: () => invalidateQueries({ queryKey: domainRoot })` when
the response is sufficient. Avoid per-row refreshes, duplicate list/detail GETs,
and polling that duplicates mutation reconciliation. Before a broad
invalidation, evaluate mutation frequency × refetch queries × users × entities,
including the 100-entity case.

## CRM Inbox navigation and emoji

Inbox selection and details use same-page history entries. They update the URL
and preserve deep links and browser Back without another App Router server
payload. The unfiltered Inbox and the forward dialog share one in-memory query.
After the first page renders, they serially load the remaining cursor pages.
Forward search and status filters use the cached rows, and both lists virtualize
their visible rows. Filtered Inbox views retain scroll-driven paging. The active
Inbox stream updates cached conversations and reconciles the first page after
reconnect. The compact CRM presentation selects peer avatars but omits the
connected account's redundant inline photo, which could add about 71 MB across
480 rows in the development snapshot. At 100 rows per page that inbox takes five
serial requests on a cold load and reuses the cached pages when forwarding.
Stored messages render immediately.
A failure in an optional background history check has a five-minute retry
cooldown across chat switches and leaves the visible history in place.

Custom emoji requests deduplicate the loaded messages by document ID and batch
up to five IDs, with a matching message as proof of access. The in-memory keys
include workspace, conversation and document IDs. Asset requests have no global
mutation feedback or focus retries. The UI uses the original text while an
asset is unavailable.

### CRM saved message templates

The shortcut picker reads only the template list (cached by the shared query
key). Hovering, focusing or opening the picker makes no source requests. Choosing
a template, or sending it as a System Bot preview, makes exactly one
`POST /telegram-channel-message-templates/source` with the template ID. The
server reads the saved template and builds the channel/invite-link source from
it in one query and returns both (`template` plus `channels`), so the rendered
text always comes from one template version. The result is not stored in the
query cache and nothing is prefetched, so parallel sends never share or cancel
each other and a stale link cannot be reused. The POST is read-only and does not
clear the server response cache.

### CRM archive and priority statuses

The Inbox archive opens a separate cursor query and loads pages on demand. Archived rows have no effective status and are excluded from status filters and counts. Restoring a row resumes its stored status.
Archive, status and tag responses patch existing cached rows; the conversation
metadata event updates other open Inbox views in the same workspace. The
summary refreshes without reloading conversation history.

VIP and ВП are explicit statuses. They take precedence over scheduled messages
and automatic reply status, and the unread filter excludes them. The unread
badge on an individual row still reflects the Telegram message count.

The compact CRM uses the same inbox, message and details queries as desktop.
Changing viewport or opening the keyboard only adjusts pane visibility and
available height. Video playback starts on demand and remains outside React
Query so bringing an inbox back into view does not reload its media.

The chat header and conversation deletion dialog share the presence query.
Telegram's user profile response classifies the peer alongside presence, so
opening a conversation still uses one lookup. Opening the deletion dialog from
the list requests a profile only when the existing snapshot is missing or
stale. No per-row fetch, polling, or persistent bot cache is added.

## Mutual promotion lists

The folder feed starts with 12 folders and fetches older pages on demand.
Completed folders are ordered before pagination by cancellation or the end of
the promotion, including expired folders awaiting lifecycle cleanup. Ready
cards render as each of the folder and placement queries resolves. Both read
models resize inline Telegram avatars once per distinct source per response
with bounded concurrency. This keeps cards and invite metrics in the same
request at 100 channels and reduces browser storage and Railway egress. The
read uses no new polling, persistence, retention, or background workers.

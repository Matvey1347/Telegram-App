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

## Internal Finance display currency

The page header’s display currency preference is saved per browser user and workspace. It starts at
the workspace accounting currency. Changing it recomputes read-only amounts
from cached native balances and the shared latest rates. Read-only rows
show the original amount first and its equivalent below when currencies
differ. The Accounts total is shown in the selected currency. Account and
transaction forms use their original currencies. The display preference
does not send a settings mutation or refetch the ledger. Dashboard and Members
present one currency per amount, using the selected currency throughout. Member
salary inputs convert to the workspace accounting currency before submission.

The Accounts total reads all visible accounts for the selected tab, independent
of card pagination. One compact account read and up to three grouped ledger
reads return one balance per native currency. Account and ledger mutations
invalidate the aggregate with the existing accounts query family. There are
no recurring jobs, writes, or channel-dependent reads (including at 100 channels).

## CRM chat history

The open thread shows cached messages while reconciling up to 100 recent
Telegram messages. A successful check is reused for 30 minutes while its query
cache is retained. Opening the inbox alone does not import history. Scrolling
back requests older Telegram messages when it reaches an unverified cursor.
There is no background polling or per-channel work.

## Anti-patterns

Do not add `onSuccess: () => invalidateQueries({ queryKey: domainRoot })` when
the response is sufficient. Avoid per-row refreshes, duplicate list/detail GETs,
and polling that duplicates mutation reconciliation. Before a broad
invalidation, evaluate mutation frequency × refetch queries × users × entities,
including the 100-entity case.

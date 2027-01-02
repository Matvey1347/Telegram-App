# Advertising and VP publication reliability

Advertising and mutual promotion are revenue-critical. The accepted UTC instant
and target channels are the publication contract. Analytics, cleanup, identity
repair and bot confirmations must not postpone dispatch. A missing baseline is
missing analytical data, not grounds to defer an accepted publication.

## Incident findings (2026-11-13)

Seven advertising placements were due at 16:30 UTC. The shared reconciliation
execution had remained RUNNING since 16:10, renewing its task lease indefinitely.
After process restart, the last lease expired at 16:46. Six remaining messages
were accepted at 16:46:05–19; all seven managed posts and placements were then
PUBLISHED. This establishes task-level head-of-line blocking; the precise stalled
remote operation was not identified. Restart restored service, not the defect.

## Implementation

- Independent due task dispatch keeps the next persisted wake armed while other
  task definitions run. In-flight configs are excluded to prevent busy loops.
- Generic LOCAL delivery has a separate task and lease from reconciliation and
  deletion. Folder VP publication has a separate lane from baseline/finalization.
- LOCAL work excludes folder VP deliveries so two lanes cannot send the same post.
- Atomic per-post claims remain authoritative; channels use a bounded pool of
  five with sequential delivery inside each channel. Native schedules await
  observed Telegram confirmation instead of being blindly sent a second time.
- Scheduled and stale-recovery deadlines are queried separately; an old
  PUBLISHING record must not hide a newer SCHEDULED deadline.
- At startup the first wake is armed from the persisted deadlines before any
  other work. Every due-deadline lane then starts on its own, so a stalled lane
  never delays another. Publication lanes (`*.publish_due`) run outside any
  queue and resolve from the due posts themselves; a missing publication config
  is recreated on its own (also on a due-work signal), independent of the other
  system defaults. A failure is retried by the recovery wake.
- Maintenance database work (other due deadlines, system defaults, automatic
  task recovery) shares one slot, so it cannot take the pool from publication.
  A maintenance deadline is read in one short transaction on one connection
  with `lock_timeout` 5 s and `statement_timeout` 15 s. A holder that keeps
  others waiting longer than 60 seconds hands the slot on. Recovery refreshes
  workspaces and re-enables configs one row at a time, each re-enable
  conditional on the auto-disarmed snapshot, so a manual disable is kept.
- Whenever a startup step settles, even late, its outcome is logged once and
  the wake is re-armed. A step is never restarted.
- Only task keys known to the running build are wake deadlines. A config with
  an unknown key (rolled-back build, manual SQL) is skipped and logged once per
  key instead of re-arming the timer at 0 ms.
- A run attempt is identified by its `startedAt`, moved in the same transaction
  as the occurrence claim. Only the current attempt records the outcome, advances the schedule
  and notifies; a superseded executor writes nothing.

## Required regression gates

Run the scheduler, due predicate, managed reconciliation, VP lifecycle,
publication journal and Telegram transport tests before changing these paths.
Cover stalled maintenance while another deadline becomes due; pending analytics;
native confirmation pending alongside a LOCAL send; channel failure isolation;
claim rejection; local runtime exclusion; future timestamps; restart recovery;
and an old recovery deadline preceding a newer scheduled message.

Manual QA on an authorized test channel: schedule ads and folder/direct VP at the
same future instant; verify Telegram message IDs, accepted timestamps, placement
statuses and notification status. Repeat with maintenance stalled and a channel
permission failure. Do not create real public posts as an unsolicited test.

## Parallel calls on one post

A failure record never overwrites `PUBLISHED` (`status: { not: PUBLISHED }` on
the write), so `deleteAt` and VP delivery confirmation survive a losing parallel
call. A manual publish against another owner's live claim gets 409 before any
write. The per-post claim stays atomic; nothing waits or queues.

## Replacing a VP post

`assertReplaceable` runs before the old post is removed and before the plan is
claimed. It refuses an old post whose send is `STARTED`/`UNKNOWN` (409
`TELEGRAM_POST_SEND_UNCONFIRMED`, the post and its journal stay) and a new post
without content, with unusable media or a dead link, or identical to one already scheduled at that
time. The row delete repeats the send condition (`onlySettled`), so a send that
became uncertain meanwhile also keeps the post. `onlyUnpublished` implies it, so
moving a whole plan (`removeLinkedPosts`), saving a started plan, a pending
publication and an ad cancellation keep such a post too, and name this reason.

Automatic checks of an uncertain send end 24 hours after it. A post published by
hand or returned to drafts has no such checks: there a person decides 15 minutes
after the send started. From then on the refusal is `TELEGRAM_POST_SEND_CHECKS_STOPPED`, and a person decides in the post's
Telegram link window: save the link of the published message, or confirm that it
is not in the channel (`POST …/confirm-not-published`). Whether the
checks ended is the server's answer (`GET …/send-check`), never the text of
`lastError`: a publication by hand stores its own. The confirmation is
refused while checks still run or when Telegram accepted any part. It turns the
send into `BLOCKED`, so the post can be replaced, deleted or published by hand,
and no automatic delivery sends it again.
A folder VP keeps that delivery `FAILED` with its reason and brings the
other channels of the post to the end before its work item ends; the folder
status does not change. `MutualPromotionPostDelivery.stoppedAt` marks such a
delivery: a publication by hand clears the journal, and no automatic lane may
send the post after it fails.

## Recovering a missing future native schedule

An operator with `posts.schedule` can ask to recover one ordinary system post
through the bot. The operation reads the original sender's complete queue,
looks up the exact scheduled IDs and reads complete channel history since the
post was created, followed by the sender's queue again. It refuses incomplete
reads or the original IDs. Other queued IDs must belong uniquely to another
system-owned native schedule of the same sender; published IDs must have an
acknowledged send operation of another non-imported system post, or a uniquely
verified, content-matching text-only system publication. Attribution
is checked again in the same serializable transaction as the update; unknown,
imported or shared identities refuse the change. The transaction also rejects
claims, send journal, admission, native recovery, pending moves, protected
groups, changed state and deadlines within 15 seconds. It keeps the accepted
time and optional slot and wakes the normal bot delivery lane; it sends no
message itself. A pending move remains ineligible until it is reconciled.

Regression: `telegram-missing-future-recovery.postgres.integration.spec.ts`,
`telegram-missing-future-evidence.spec.ts` and
`telegram-mtproto-history-read.spec.ts`.

## Durable recovery and remote uncertainty

Each immediate send now has an immutable post/ordinal/payload/source identity.
The journal persists STARTED before the network request and ACKED with accepted
Telegram IDs before the next operation. A partial prefix cannot authorize replay
of an uncertain follow-up. Explicit Telegram 429 rejection stores retry_after;
other definite 4xx responses become actionable BLOCKED failures. Network failure,
5xx, lost responses and failed acknowledgement persistence are UNKNOWN and enter
remote identity reconciliation, never blind resend. Authenticated manual retry
can reset only definite rejected operations in its workspace/channel.
Manual scheduling resets them, and stores the publication slot, only in the
transaction of a successful schedule: a refused request changes neither. The
slot is claimed in the same admission. An advertising or VP post is refused only
for a post at that exact instant (in a content slot: another protected post) or
for another slot request still in flight, never for a busy lock, an admission
without a slot or a post elsewhere within the second. All claims of one
instant share one lock. Advertising priority stays: a content post already
stored in a content slot does not refuse a later advertising or VP post.
A `FAILED` post with a next attempt holds its time like a scheduled one, both in
these claims and in the list of free slots; without a next attempt it holds
nothing. A waiting content post in a content slot does not refuse an ad or VP.
Only scheduling asks this: delivery and retries never check the slot, so
a post already scheduled at that time still goes out. Regression:
`telegram-managed-post-retry-slot.postgres.integration.spec.ts` (task 9997).

A person can put a ready draft in the place of a scheduled post
(`telegram-managed-post-replacement.ts`, task 9931). One transaction returns the
old post to drafts and schedules the draft through the bot at the same instant
and slot, so both can never go out. A native post is cancelled in Telegram first,
with the ordinary acknowledged cancellation, after every check of the draft and at
least 5 minutes ahead. If the draft is then refused, the old post keeps its time
through the bot.

The intent (`botApiConversionIntent.replacement`) and a 90-second lease
(`deliveryNextAttemptAt`) are saved with the claim, before Telegram is asked to
delete anything. If the API dies or loses Telegram's answer, `publish_due` wakes
at the end of the lease and settles the old post without a person
(`telegram-managed-post-replacement-recovery.ts`): an acknowledged cancellation,
or, before the time, a message absent from the original sender's complete queue
and from the channel history, makes it a bot post at the same time. The message
itself in the queue, or the same content published or queued for the same second
under another ID, stays Telegram's, and the claim is released. The draft stays a
draft.

Anything else proves nothing: a merely similar message, the same text already
recorded for a placement or for a send of another post, a part of an album, an
unreadable account or history, or absence read from 15 seconds before the time on
(a message may have left the queue and not be in the history yet; nothing we know
excludes it). The claim then stays, nothing is sent and the post shows
`REPLACEMENT_UNCONFIRMED`. Telegram is read again every 30 seconds for the first
5 minutes, then every 15 minutes, and every 30 seconds again from 10 minutes
before the time: about 140 reads for a post a day ahead. After a flood wait the
account reads nothing for these posts until the wait ends. Ten minutes after the
time the post becomes an ordinary `NATIVE_SCHEDULE_MISSING` failure: the overdue
report goes out, and a person restores it (the restore checks Telegram first) or
deletes it. A message with the same text that is recorded nowhere is taken for
this post.
The recovery reads run beside the
publication pass and never hold it. The same crash in a plain return to drafts
or a bot conversion is still finished by a person.
Ads, VP, batch, imported and already started posts are refused. Regression:
`telegram-managed-post-replacement.postgres.integration.spec.ts`.

Checks of an UNKNOWN outcome age out (`managed-post-unknown-check.ts`), counted
from the start of the unresolved send: every 5 minutes for 30 minutes, hourly up
to 4 hours, then every 4 hours, with a last one at 24 hours (16 in total). The
post then stays `FAILED` with no next attempt and a message asking for a manual
check; the due task and VP re-admission do not restart it. VP ends the logical
publish work as `FAILED` once no other channel of it still waits. The post's check button
still recovers it. Regressions: dispatcher spec and
`telegram-managed-post-unknown-check.postgres.integration.spec.ts`.

MTProto `publishPost` tells these apart itself. Before the first change on
Telegram every failure is a rejection (RPC 400/401/403 keep their code, FLOOD_WAIT
becomes 429; connection, media and cancellation failures may retry on the next dispatcher
pass without an added delay, at most 5 attempts, then BLOCKED). After it, only an RPC 400/401/403/420 with no accepted
part is definite. `RANDOM_ID_DUPLICATE`, any refusal that follows a hidden
library retry after a server error, and any refusal after the sender was replaced
(DC switch) stay UNKNOWN.

A native schedule's admission follows the same classification: a definite
non-send releases it, so the post can be scheduled again; an unclear outcome
keeps it. The owner releases it with the post's check button, which refuses while
the sending account's queue (history too once due) has an unowned message at that
time, or while the post is claimed. An admission without a recorded sender stays
held. The publisher never waits for a late admission.

For ordinary posts, replace a native schedule only under its scoped claim and
through the original sender. Check the stored channel, IDs, content and prior
schedule before deleting, and require Telegram's acknowledgement for those
exact IDs before sending the replacement. A timeout or an empty queue seen by
another reader cannot clear an unresolved claim. Channel reset takes explicit
post IDs and reports each item separately. An empty selection performs zero
remote mutations. This flow does not own advertising or VP posts.

A pending explicit Bot API conversion can be recovered with a standalone
`PATCH /api/telegram-channels/:id/managed-posts/:postId` containing
`{"recoverNativeScheduleToBotApi":true}`. An earlier request must have received
an explicit channel-wide `CHAT_ADMIN_REQUIRED` rejection from
`DeleteScheduledMessages`. Conversion uses an isolated MTProto connection
with one request attempt, so the rejection cannot follow a hidden client
retry. If the sender's session cannot be obtained before the deadline, the
request stops. The rejection stores a fingerprint of the original messages
with the blocking claim. An in-flight request, a lost reply, an incomplete
ACK and a legacy claim without this evidence retain their fence.

The original MTProto sender must still see every scheduled ID at the same
future time and with the same fingerprint. For plain messages and ordinary
photos this includes photo identity, exact caption and Telegram entities,
including link destinations. Recovery uses the saved bot and payload. After
rotating the claim by compare-and-set and completing local checks, it reads
and verifies the identity on the same connection immediately before deletion.
Only an acknowledgement covering every original ID for the same channel without
a publication mapping opens the Bot API deadline.

Telegram accepts IDs but does not support a conditional delete by message version.
A concurrent external edit can land between the last read and deletion. When the
operation requires protection against external edits in that interval, leave the
claim fenced unless exclusive editing of the original can be established.

For an unconfirmed legacy claim with a visible native schedule, record the
original sender, channel, IDs and deadline and let Telegram publish it in its
existing slot. Verify the live message IDs from the original account after
the deadline and attach that evidence to the incident for reconciliation.
When an ID is missing, reopening Bot API delivery requires a durable Telegram
cancellation receipt covering the exact original channel and IDs, or
equivalent authoritative evidence that they were removed and never published.
A different reader's queue, partial ID matches and absence from bounded history
do not establish this. Keep the claim fenced until an audited reconciliation
resolves the recorded outcome.

For owner-approved withdrawal of an exact visible legacy original, use
`GET /api/telegram-channels/:channelId/managed-posts/:postId/operator-legacy-withdrawal`
to obtain the sender, Telegram payload, schedule, slot, revision and approval
digest. Verify the original account's Telegram user ID independently of a
current login if the integration was reauthorized. Add only the reviewed
digest to the deployment's `TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS` list.
With the setting unset or blank, the operator endpoint admits zero withdrawals.
A malformed entry, including an empty field in a comma-separated list,
disables the whole list and logs a warning without exposing any entries. The
publication workers start normally.

The owner then sends a POST to the same route with `expectedClaim`,
`expectedRevision`, `expectedTelegramUserId` and `approvedFingerprint`.
A changed tuple requires a new review. The owner authorization and the
approval digest cover only one ordinary first-party post. The transaction
fences that exact claim and stores the approved Telegram snapshot, the Bot
payload and a local revision. The isolated MTProto connection verifies the
original administrator and rereads the full scheduled payload immediately
before its one deletion request. Telegram's version limitation still applies.

One deletion update for the exact channel and complete original ID set,
without `sent_messages`, is required. Split updates, repeated updates and
duplicate IDs provide no acknowledgement. The application records that ACK
before reading the original queue for absence. A competing old DELETE can
remove the same native IDs first. It cannot change the local claim or delete a
later Bot API delivery. Both the exact ACK and absence are required before
the application atomically opens Bot API at the original future deadline and
slot. The audit survives projection.

After a failed readback or interrupted projection, an owner can repeat the
same approved POST for an `ACKED` journal. It verifies the original account
and reads the queue. It never issues another DELETE. A `PREPARED` journal
stays resumable under the operator claim, including during the final queue
read. Repeating the approved POST revalidates the original sender, snapshot
and future slot. An atomic transition to `DISPATCHING` fences every competing
attempt immediately before DELETE. The original legacy claim stays retired.
Only the live invocation that won the transition can return the journal to
`PREPARED` if its final checkpoint stops it before calling Telegram. A crash
or uncertain dispatch keeps `DISPATCHING` fenced. A definitive channel-wide
rejection is recorded separately.

Scheduled import checks the durable withdrawal journal after reading existing
posts. Evidence blocks import only in the same workspace and channel for the
same Telegram account, scheduled message ID and date, including when a stale
queue snapshot arrives after Bot API projection cleared the local native IDs.
The journal belongs to the channel and survives deletion of the converted post.

To release a future slot held by a `MISSING` native duplicate whose identical
content is already published, use `GET .../operator-legacy-withdrawal/missing-duplicate?publishedPostId=`.
It requires the original sender's complete queue, a complete exact-ID lookup and
complete history showing only the one published copy. The queue is read on the
history read's connection with its resolved channel: resolving a private channel
again can outlast the 20-second dialog scan. A failed read is logged with the
read and, for our own deadlines, the deadline that expired. Partial reads, claims,
uncertain sends, ads, VP, batches, albums and inline buttons are refused. The live
caption must carry the same link destinations, custom emoji, mentions and styles,
and the live photo is downloaded and compared with the stored one; anything
unreadable is refused. The comparison tolerates Telegram's re-encoding, so check
the live photo by eye for faint edits before approving. No other published post
or synced channel message, of any age, may have the same text, and a Telegram
search of the whole channel for the caption's words must be complete and return
only the known copy. A caption without words to search for is refused. Append the
reviewed digest to `TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS`, keeping existing entries
(one malformed or empty entry disables the whole list), then POST
`publishedPostId`, `expectedRevision` and `approvedFingerprint` to the same route.
The operation makes no Telegram send or delete. One transaction rechecks both
rows, retires the duplicate as `FAILED`, clears its time and slot, and records the
proof in the withdrawal journal, which also blocks a later import of that
scheduled ID and date. Import and retirement take the same lock for that channel
and scheduled ID, and the import rereads the journal under it before writing, so
an import that was already downloading media cannot recreate the row. Any change to the duplicate's row, including a sync that
rewrites `MISSING`, invalidates the approval and needs a new preview.

Missing-schedule sync compares the native schedule, sender, revision, IDs and
unclaimed state it observed before writing. Run the compatible sync and Bot
API workers before enabling approvals. A stale worker using an unconditional
missing write can still invalidate a claimed withdrawal until upgraded.

Per-post claims and a dispatch context fence replace whole-batch waiting.
A 30-second dispatch deadline aborts the transport and fences preparation that
resumes later. Fencing is rechecked after the database ownership read and before
each new remote operation; cancelled/ended VP is excluded. An already-started
request remains journaled as uncertain until its outcome is recovered. The next
channel/batch does not await that promise. MTProto cancellation closes its
connection and checks cancellation before subsequent sends; Bot requests retain
real fetch abort deadlines. Post-publication emoji repair cannot hold dispatch.

Failed recoverable VP posts also retain an independent LOCAL recovery driver,
even if one sibling permanently fails. Retry eligibility respects folder
cancellation and end time. Definitive rejected operations honor persisted retry
dates; preflight retries back off to fifteen minutes. Ambiguous recovery checks
are spaced five minutes apart. No background empty polling is added.

Delivery cannot be guaranteed while Telegram is unavailable or permissions are
removed. Bot API has no client idempotency key or arbitrary history read; if a
response is lost and a connected account cannot prove a unique remote match,
the failure stays visible and is not resent speculatively. Server dispatch time
and Telegram acceptance time are recorded separately; network latency and
Telegram rate limits cannot be represented as exact zero-latency acceptance.

## Recovering an edited direct VP draft (task 79)

A full-plan reschedule saves the edited title, content and schedule in the same
write that claims the plan. It retains the old placement links until cleanup is
confirmed. Retry an interrupted change from the editor with a full reschedule.
Individual post and channel actions cannot take over that cleanup. Once cleanup
is confirmed, each managed post is created in the same transaction that links it
to the plan. A handled scheduling error leaves a draft that can resume without
recreating already scheduled posts. If the process stops abruptly, reopen the
editor and repeat the full reschedule. Claim revision checks prevent an older
run from overwriting a takeover.

On a test database and private test channel, edit an existing VP with a fresh
title, text and schedule. Reject deletion after one old post has been deleted
and reload the promotion. Verify the edited content and old placement evidence.
Reopen the promotion and schedule again. Reject scheduling after one new
placement is accepted, then resume and verify each channel has exactly one
replacement at its accepted time. Remove the promotion and its test posts.

## A VP post and its link are one write (task 80)

A managed post made for a VP placement and the link that records it on the
plan commit together, in the transaction `createManagedPost` already opens
(`onCreated`). The server job `cross_promotion.schedule` and the synchronous
create route (`createAndSchedule`) both use it. A failed link write leaves no
draft; a repeated request creates exactly one linked post. Nothing in that
transaction calls Telegram: scheduling and sending still happen after the
commit, so claims, deadlines and transport are unchanged. Resume and replace
keep their own checkpoint writes and are a separate slice.

Local QA with a test workspace and stubbed Telegram transport: make the link
write fail once during a synchronous create. The workspace has no new draft
post; repeating the request leaves one linked post per channel.

## Premium emoji posts go out through the Premium account (nexeloq-tasks 178)

Telegram drops custom emoji from bot messages. At its time, a server-scheduled
organic post with custom emoji, without inline buttons and rich formatting, is
first sent by the connected Premium account and is never edited afterwards. Ads,
VP and posts a bot already started stay on the bot path. Nothing is scheduled
inside Telegram. The account gets one attempt, on the first claim with an empty
journal and only if a bot can take over. It has 15 seconds to connect, download
and upload media; the limit ends right before the publishing request. For this
attempt only that request counts as the start of the send, and a flood wait of
any length is a refusal instead of a hidden sleep. Any definite non-send, 429 and
content refusals included, is recorded as `SENDER_REFUSED`, and the bot sends
the post in the same claim. An unclear outcome stays UNKNOWN as before.
Regression: `managed-post-premium-emoji-sender.spec.ts`,
`telegram-hand-over-client.spec.ts`.

## Migration and verification

The additive migration creates operation journals and per-post claim/retry
metadata. Legacy active LOCAL sends are backfilled as UNKNOWN with expired
claims so rollout recovers them without interpreting an empty journal as no-send.
Migrations and schema verification passed on a disposable PostgreSQL database.
Real two-client integration tests prove atomic ownership, lost-response safety,
429 continuation without prefix duplication and single publisher ownership.
The Nest module dependency smoke test also passes without production secrets.

The schema change is additive; external API contracts, frontend polling and
process count are unchanged. Journals are retained with their managed post and
cascade on its deletion; accepted operation evidence must outlive retries. Due reads use existing status/time indexes. At 100 due channels,
100 messages still require approximately 100 send operations plus media and
existing persistence; independent dispatch reduces serial latency, not operation count. New task configs add constant metadata and actual-due reads; idle work
must stay disarmed. Existing operational history retention applies. No new
telemetry or RAM baseline service is added.

## Production release evidence — 2026-11-13

Merged implementation PR #3 and claim recovery PR #4 into main. Railway
deployment `d685c0b6-e92e-4162-9a59-c615b783c359` for commit
`73a8c3293c09178c63f08003de847cc998e85afe` reached SUCCESS; the migration is
applied and public API health returns HTTP 200. Both deadline tasks are enabled.

Canonical production smoke in existing private Test channels scheduled one
ad and one folder VP at 21:58:20.647 UTC. Telegram acknowledgements were recorded
after 4,178 ms and 4,543 ms respectively, with one message ID per post; the ad
placement and VP delivery both became PUBLISHED. Four future VP fixture posts
were cancelled. An earlier rollout smoke also published both (4,579/5,233 ms);
its cleanup incorrectly attempted the unpublished-ad cancellation action after
publication. The smoke script now cancels only unpublished placements. Published
test artifacts were removed separately with fixture/private-channel guards.
The original Mira deal retains all seven post and placement PUBLISHED statuses.

Verification: 218 focused tests plus four real PostgreSQL integration tests;
API types/build, module DI and focused new-file lint passed. Full suite and
architecture retain unrelated existing failures documented in the execution
plan. The disposable PostgreSQL container was stopped. No dev server remains.

QA reproduction: set explicit SMOKE_WORKSPACE_ID and two distinct private test
channel IDs, inject production variables using Railway run, and execute the
guarded smoke script. It creates zero-value fixture placements, validates
message IDs and placement states, and cancels future VP work. Run only with the
explicit publish-private-test-only guard, never against a customer channel.

Final admission hardening bounds journal/claim admission to five seconds per
post, with up to 25 independent admissions in the existing due batch. A late
claim result cannot start a remote send; its durable lease expires for recovery.
Explicit rescheduling clears only definite BLOCKED/REJECTED operations after
validation, preserving ACKED/STARTED/UNKNOWN evidence. Regression tests cover
hung admission, late claims and manual publish/reschedule recovery. Final
focused rerun: 22 suites / 127 tests passed (four real-database tests skipped in
this rerun; those passed separately above); API typecheck and build passed.
Turing read-only integration review found no release blocker.

## Preventing identical scheduled posts

The managed-post scheduler checks the workspace, destination, Telegram second,
and canonical text, ordered media and buttons before accepting a schedule. A
unique database admission serializes competing requests, including local and
Telegram-native schedules. The deadline and destination of the accepted post
stay intact. For native replacement, admission completes before removing the
previous schedule.

IDs accepted for a first native schedule are written in one statement before
the projection transaction, in one batch with the admission release (and,
for a manual request, its publication slot and journal reset). If the
projection then fails or expires, the post stays `SCHEDULED` with those IDs;
nothing is sent again. If that batch fails too, the post is not marked `FAILED`,
the admission stays held and the write is repeated in the background after 2 s,
15 s, 1 and 5 minutes. A restart or a longer outage in that window loses the IDs. Replacements keep their own acknowledgement in the recovery journal.

A native request whose result could not be persisted retains its admission.
Verify the corresponding account, channel, content, instant and Telegram IDs
before reconciling. For replacement, the verified native acknowledgement
projects the accepted IDs and clears the admission atomically. Keep an uncertain
first-send admission until an operator verifies its outcome. A timeout alone
does not justify another send. Successful schedules release the short-lived
admissions in the same transaction as their local projection.

This check adds no recurring reads, jobs, or remote requests. Each new schedule
adds an admission insert, a version read, a bounded channel/time lookup and a
release. At 100 new schedules that is about 400 database statements with the existing Telegram
request count. Idle compute and the due publication lane do no additional work.
Only unresolved admissions remain stored until reconciliation.

## Channel ending and watermark (task 240)

Scheduling a draft and "publish now" first give an ordinary post the ending and
the avatar watermark of its channel (`telegram-managed-post-branding.service.ts`).
Ads, VP, batch and bot-ad posts are excluded by the query, and a due delivery
(`managedPostDeliveryContext`) never enters this step. The step is fail-open:
the watermark has 10 seconds, and any error is logged and the post goes out as
it is. A photo counts as watermarked only when it is stored under
`telegram/post-images/`; photos a person uploads or
sends to the System Bot go to `telegram/post-uploads/`. Older uploads, and AI
images made while the watermark was off, are already under `post-images/` and
are left as they are.
A closing line that only carries another link of the same channel is replaced by
the current ending, so an outdated link does not survive scheduling.

## Moving a scheduled post by intent

A Telegram-native scheduled post is moved level-triggered: the requested time
is stored, and passes converge Telegram to it. Only
`TelegramManagedPostMoveRequestService.request` creates an intent. Its callers
are the VP moves below and the time of an ad in a deal; without a request the
wake finds no intent and makes no Telegram call.

**Ads.** A deal edit or a placement's scheduling gives the post its time through
`prepareAdPostSchedule` (`telegram-ad-sales-post-schedule.ts`). A post already in
Telegram's queue is moved by intent and keeps its messages: it is never
cancelled and sent again. Any other post is scheduled as before. A move whose
current or new time is ten minutes ahead or less is refused with
`AD_POST_MOVE_TOO_CLOSE` before anything is saved, the new format included. The
placement takes the requested time once the request is accepted (`MOVED` or
`PENDING`); a refusal leaves both times. Regression:
`telegram-ad-sales-native-move.postgres.integration.spec.ts` (task 9711).

**VP endpoint.** `PATCH cross-promotion-plans/:id/publications/:publicationId/times`
with `{ from, to }` (ISO; contract `CrossPromotionPublicationTimesMoveRequest`
and `CrossPromotionPublicationTimesMoveResponse` in `packages/shared`). It
requests a move for every channel post of the publication shown at `from`, one
after another; each channel moves on its own, and a refusal of one never undoes
another. The plan then shows `to` for the accepted channels (a conditional
write on the plan's `updatedAt`, read again up to three times), and their
planned deletion moves by the same amount, so a post stays up as long as
planned. The same write keeps the plan's own time (`scheduledAt`, the
earliest publisher placement) and the legacy `publisherPlacements` mirror in
step, and pulls `nextDueAt` forward to `to` when that is earlier: the
lifecycle only looks at a plan once `nextDueAt` has come, so a post moved
earlier is confirmed and deleted on its new schedule, not at the old time.
The plan is written whatever ends the loop: an unexpected error
(not an HTTP refusal) reads the post back; a stored intent for `to` counts
as accepted (`PENDING` with the error), anything else as `REFUSED`. If even
that read fails, the channels accepted so far are recorded before the error
is returned. `to` is rounded down to whole seconds, as the request does.
Responses:
- 200 `{ plan, channels }`: every channel accepted (`MOVED` or `PENDING`);
- 400: the time is not more than ten minutes ahead (nothing was requested
  beyond the first channel) or the body is not ISO;
- 404: plan or publication not found;
- 409: the plan is being rescheduled or cancelled, no channel is at `from`
  any more (reload), or Telegram refused at least one channel. A refusal's
  body is `{ message, plan, channels }`, where each refused channel has
  `state: 'REFUSED'` and Telegram's text in `error`.

The plan's time is the requested one; the post's own state (`scheduledAt`,
`scheduleIntentError`) shows whether Telegram has converged.

**Wake.** `telegram.managed_posts.reconcile_due` is also due at the earliest
`scheduleCheckAt` of a post that is `SCHEDULED`, `PUBLISHING` or `FAILED` and
has a target (`managedPostScheduleIntentWhere`); no timer or polling is added.
After identity reconciliation (which marks native posts published), every run
clears what is left of the intent of published posts in one statement
(`clearPublished`): a moved post has no read-back planned after its last look,
so this cannot wait for one. It also increments `scheduleIntentRevision`, so a
pass or a refused request read before it (whose withdrawal is conditional on
the revision) cannot put the intent back on the published post. A failure is
logged and left to the next run; it never fails `reconcile_due`. The partial index
`TelegramManagedPost_scheduleCheckAt_pending_idx` on `scheduleCheckAt` where
`scheduleTargetAt` is set (migration
`20261212090000_managed_post_schedule_check_index`, built `CONCURRENTLY`)
serves the wake, the flood deferral and that clearing; it holds only posts
with a move intent.

*Index check after deploy.* An interrupted `CONCURRENTLY` build leaves an
INVALID index, and a repeated migration skips it (`IF NOT EXISTS`). After the
deploy, this must return `true`:

```sql
SELECT indisvalid FROM pg_index
WHERE indexrelid = '"TelegramManagedPost_scheduleCheckAt_pending_idx"'::regclass;
```

If it returns `false`, rebuild it outside a publication window:

```sql
DROP INDEX CONCURRENTLY IF EXISTS "TelegramManagedPost_scheduleCheckAt_pending_idx";
CREATE INDEX CONCURRENTLY "TelegramManagedPost_scheduleCheckAt_pending_idx"
ON "TelegramManagedPost"("scheduleCheckAt") WHERE "scheduleTargetAt" IS NOT NULL;
```
Each run first calls `convergeDue`: due intents, oldest first, one after
another, listed `MANAGED_POST_MOVES_PER_WAKE` (5) at a time, batch after batch
until none is due or 60 seconds (monotonic clock) have passed; no move or
batch starts after that, and the rest stay due and re-arm the wake. A move is
tried at most once per run, so a failing one never holds the others. Every
pass re-reads its row and skips a post that is no longer due (a flood wait on
the same account deferred it meanwhile). A failing pass is logged as a warning and
does not stop the others; its intent stays due, and the scheduler's no-progress
backoff (up to 15 minutes) keeps it from waking in a loop. Moves run before identity,
local delivery and auto-deletion in the same run.

**Request.** `request` admits a move only when both the current and the new
time are more than `MANAGED_POST_MOVE_MARGIN_MS` (10 minutes) ahead; that
includes the time Telegram still shows while another move is pending. The new
time is rounded down to whole seconds. One conditional write stores the
intent: the post is `SCHEDULED`, unclaimed, has no uncertain send or native
replacement in progress, the revision is the one read, and the caller's time
is the pending target or the observed time. The chain keeps only future times
and holds at most `MANAGED_POST_MOVE_TIMES_LIMIT` (8); a request beyond it is
refused. One pass runs right away, then one more look a minute later unless an
error was recorded. A refusal restores the previous intent (under a new
revision, still waiting out the refusal's pause) and is returned as an error
only when nothing moved is confirmed: no edit was sent, or the read after the
edit shows the old time. Otherwise (a partly moved album, an edit cut by a
flood wait and not read back) the request keeps its error and is repaired. If
a newer request took over meanwhile, the caller gets a conflict instead. A
LOCAL schedule without Telegram IDs is moved by one conditional write of
`scheduledAt`, which re-arms `publish_due` (the time may be earlier); a folder
VP delivery keeps its own schedule and is not moved this way.

**State** on `TelegramManagedPost` (migration
`20261210180000_managed_post_schedule_intent`):
- `scheduledAt`: the time last observed in Telegram's scheduled queue;
- `scheduleTargetAt`: the requested time (the intent), kept until the post is
  published, deleted, scheduled anew or taken off its schedule
  (`noScheduleIntent`);
- `scheduleCheckAt`: when the intent is next read back; null when nothing is
  planned;
- `scheduleIntentRevision`: incremented by every move request;
- `scheduleIntentError`: Telegram's last refusal of the pending move;
- `scheduleIntentTimes`: every time of the chain (the original time and each
  requested one, at most 8), cleared once the post is published.

**Pass.** `TelegramManagedPostScheduleIntentService.converge` makes one pass:
- It reads the queue. If the messages do not all show the target (compared in
  whole seconds, as Telegram keeps them) and both the shown and the requested
  time are further than `MANAGED_POST_MOVE_CUTOFF_MS` (2 minutes) ahead, it
  edits `schedule_date` of the same message IDs, then reads again.
- It never cancels, deletes or resends. An edit that lands late or twice is
  harmless: the next pass sees Telegram's time and corrects it.
- A uniform observed time is recorded as `scheduledAt`, so identity, lifecycle
  and VP deadlines follow the time Telegram really holds. A kept `ACKED`
  native-replacement acknowledgement moves to it in the same transaction.
- Every write is conditional on the revision the pass read, on `SCHEDULED`
  and on no claim owner. The target value alone is not enough: after requests
  T1 → T2 → T1 an older T1 pass would match and record T1 while Telegram shows
  T2. The revision never repeats, so a newer request or a claiming operation
  always wins.
- A post claimed by a delivery, a replacement or a cancellation gets no read
  and no edit; it is read again when the claim expires (at least a minute),
  until the cutoff. A claim seen only by the final write makes the write
  conditional fail; an edit sent meanwhile is harmless (same IDs, no resend).
- Publication priority: if the same MTProto account has a post being sent
  under a live claim, a LOCAL post due within
  `MANAGED_POST_PUBLICATION_PRIORITY_MS` (5 minutes either side), or a
  LOCAL retry due within it, the move yields without reading and is looked at
  a minute later. Long-overdue, abandoned or failed posts without a due retry
  do not count, so a move never yields to them forever. One database query;
  native schedules are sent by Telegram and do not count.
- An account refused by the application (4xx: not connected, no access) is
  recorded in `scheduleIntentError` and read again after 15 minutes; any other
  lookup failure is retried a minute later without an error. A post without an
  MTProto source is recorded and nothing more is planned.
- Published: the intent, its error and its chain are cleared. Failed or being
  sent: looked at again after 15 minutes, until the cutoff, so a post back in
  `SCHEDULED` keeps converging. Draft: nothing more is planned. No error is
  recorded for these. A deleted row is left alone.

**Read-back plan.**
- Not shown, or unread for an unknown reason (timeout, 5xx, network): again
  after `MANAGED_POST_MOVE_RECHECK_MS` (1 minute), until the cutoff, also when
  no time was ever observed.
- A definite answer to the read or the edit (4xx, revoked session): stored in
  `scheduleIntentError`; the next read waits
  `MANAGED_POST_MOVE_REFUSED_RECHECK_MS` (15 minutes). A pass that sees the
  target clears it.
- FLOOD_WAIT: stored the same way, but the next read waits exactly the flood
  wait (at least a minute). A short wait in the middle of an album therefore
  does not leave the album split until the cutoff; the next pass edits the
  remaining messages. Once the pass has committed, every other pending move of
  the same MTProto account that is due earlier is deferred to the end of the
  wait (one statement, `deferAccountMovesSql`), so the account is not asked
  again while Telegram refuses it. Other accounts are not affected. The
  deferral is best effort and outside the pass's transaction: two passes of
  one account meeting a flood wait at once never hold their own row while
  locking the other's (no deadlock), and a failed deferral only costs another
  move one read that meets the wait. The deferred
  moves keep their order one millisecond apart: equal times would leave the
  wake's earliest due time unchanged after each run, and the scheduler's
  no-progress backoff would then stretch a long queue of one account to 15
  minutes between runs (and hold identity and deletion work with it).
- Shown: one last look before every future time of the chain (the requested
  one, the last observed one and every earlier one), each three minutes ahead
  of it. They catch an edit that landed late, including one to a time outside
  the last old/new pair (A → B → C, a late edit to A).
- All messages gone from the queue: published or deleted; identity
  reconciliation takes over. Only part of an album gone: recorded in
  `scheduleIntentError`, nothing more planned.
- An edit refused with a flood wait is not followed by a read on the same
  account; what applied before the wait is unknown, so no time is recorded,
  and the next pass waits out the flood wait.

**Edits** (`editTelegramScheduledMessagesDate`). The account's pooled
transport is borrowed without an abort signal: a move never closes the shared
transport, so a publication of the same account is never interrupted. Each
message is one `sender.send` (no library retry after FLOOD_WAIT or 5xx). Right
before every send the 20-second budget (monotonic clock) and the cutoff of
every observed time are checked; past either nothing more is sent. At most one
move per account is in flight; a request that never settles gives its borrow
back after 5 minutes. A 4xx answer refuses that edit
(`TelegramScheduledMoveRefused`); earlier album edits may have succeeded. The
next read checks every stored message ID, respecting any flood wait. The
Teleproto dependency is pinned because single-attempt edits use `_sender.send`.

The pool waits up to 5 seconds for the last borrower's transport to close.
Publication returns its send outcome immediately while cleanup continues. If
shutdown stalls, the pool refuses further borrows of that session until
physical shutdown is confirmed. Other sessions can continue independently.

**Invariant.** The post goes out exactly once, at a time the user chose.
Which of those times is not guaranteed when Telegram cannot be reached before
the cutoff, and delivery itself is never guaranteed during Telegram outages.
The remaining cases where it goes out at an unintended time:

- **W1.** Telegram or the account is unavailable until the cutoff (outage,
  revoked rights, flood wait). The post goes out at the time Telegram holds
  (the old time or an earlier request), once.
- **W2 (residual risk).** An edit accepted by Telegram takes effect after the
  last look before the cutoff. The post goes out at that edit's time, an
  earlier choice of the user, once. The last looks make this improbable, not
  impossible.
- **W3.** An album is still split at the cutoff. Each message goes out once,
  at one of the chosen times.
- **W4.** Telegram changed the message IDs on edit. Nothing is observed for
  the stored IDs, no time is recorded, and the post goes out at the time
  Telegram holds. Checked on the authorized test channel by the
  [W4 protocol](VP_MOVE_W4_PROTOCOL.md); the workspace and channel allowlists
  were removed in R1b3b, so moves are open to every workspace.
  Run on 2026-12-12 (test plan on "Test 2", since cleaned up): the message ID
  was kept (scheduled 9), the read-back showed the new time, and a time
  inside the margin was refused with 400. Delivery was confirmed only by the
  app's identity match, not in Telegram itself.
- **Late release after a date edit (open risk).** In the same run, Telegram
  released the moved post at 13:05:09 for a new time of 13:00:00 (+5 min).
  An unmoved control post in the same channel went out at 13:55:22 for
  13:55:00 (+22 s), and the app's own identity check at 13:03:31 had not yet
  found the moved post, so the delay was Telegram's, not a read of ours. It
  stayed well ahead of the old time, and nothing went out twice. Until it is
  understood, a moved post may go out up to about five minutes after its new
  time (a Telegram property; the app cannot shorten it).

No pass cancels, deletes or resends a message, so no pass loses or duplicates
one; in W3 the album's messages go out at different chosen times.

**Migration.** Idempotent (`IF NOT EXISTS`), in a transaction with
`SET LOCAL lock_timeout = '5s'`; behind a long transaction it fails without
partial effect. After such a failure: `prisma migrate resolve --rolled-back`,
then deploy again. Rollback is forward-fix: the pre-deploy schema check refuses
a build without the columns.

## Railway deploy stop window (task 85)

- Single source of build/start config for `Nexeloq API`: root `railway.json`
  (DOCKERFILE, `node scripts/deployment/start-railway.mjs`). Railway applies
  config-as-code over the dashboard, so the dashboard's RAILPACK /
  `pnpm --filter api start:prod:railway` fields are stale and ignored (verified
  from deployment logs: the PID 1 process is the `start-railway.mjs` supervisor).
- `deploy.drainingSeconds` = 30 in `railway.json` (the coordinator also sets the
  service variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30`; same value). On
  SIGTERM the supervisor gives children `CHILD_SHUTDOWN_TIMEOUT_MS` = 25 s
  (`scripts/deployment/shutdown-timing.mjs`) before SIGKILL, ahead of Railway's 30 s.
- The API starts the scheduled task and workspace job drains together. Each
  can wait up to 20 s before Prisma closes. Finished runs clear their claims;
  runs still active at the deadline retain their leases for recovery. About
  5 s remain for CRM lease release, Prisma and HTTP close.
  Prisma first lets open transactions finish, 3 s at most: a disconnect during
  an opening transaction hangs until that transaction times out, and then the
  CRM lease is never released (`prisma-shutdown.postgres.spec.ts`).
- Keep the supervisor timeout below the draining window; the regression test
  `shutdown-timing.test.mjs` enforces it against `railway.json`.

## Confirming a native publication by content (task 86)

A natively scheduled post has no stored link between its scheduled message ID
and the published one, so identity reconciliation promotes `SCHEDULED` to
`PUBLISHED` only when exactly one published message matches the post's visible
text, media count and time window. Two cases kept really published posts
`SCHEDULED`/`MISSING` forever, each rechecked every 30 minutes:

- **Apostrophes.** GramJS HTML escapes `'` as `&#x27;`. The importer now decodes
  it (`telegramHtmlToManagedMarkup`), and the comparison folds `&#x27;`, `&#39;`
  and `&apos;` on both sides, so rows imported earlier match as they are. Their
  stored text still holds the entity: a still-scheduled import is rewritten by
  the next scheduled-post import. Saving a published import with the legacy
  `&#x27;` in its stored text decodes that entity before the Telegram edit and
  saves the decoded text.
- **Recurring caption.** When several posts share one visible text, each of
  them matches the others' messages. Automatic reconciliation and the
  verification buttons (both pass `ownSlot = true` to
  `selectPublishedIdentityMatch`) then consider the single publication released from one
  second before to 90 seconds after the post's own slot (production p99 is
  48 s). Messages that already identify another post of the channel are
  dropped before that choice (`claimedMessageIds`), including a sole match.
  The placeholder ID `0` identifies no message. A slot choice is refused
  when any other non-draft post has a stored `scheduledAt` within 90 s before
  to 1 s after the candidate message. For a sole content match the same
  window checks for non-draft peers with the same visible text and no real
  Telegram ID. A peer may own the message, and a wrong link would allow
  the post's `deleteAt` to remove it. Explicit verification retains a missing
  import when the history still contains a possible match. Both checks use
  one query per channel per pass (`loadChannelPeers`), updated in memory as
  posts are linked. Deletion,
  rescheduling, explicit sync and recovery keep the
  strict rule: several matches are never resolved.
- **Named by a person.** What automatic matching leaves `SCHEDULED`/`MISSING`
  can be linked by hand through `PATCH …/telegram-url`
  (`telegram-managed-post-missed-native-link.ts`): the schedule is native,
  overdue by 15 minutes, never attempted, not an ad, a VP (folder or direct) or
  a batch, and has no auto-delete timer, which would remove the message once the
  post is published. The message is in the synced channel history within 6 h of
  the slot with equal visible text. `publishedAt` is the time of that message.
  Nothing is read from or sent to Telegram, and any other scheduled post still
  refuses a manual link. A message already bound to another post by automatic
  matching may be named too: then two posts share its ID until the other one is
  relinked, and deleting either with its Telegram copy removes that message.

Rollout: every promoted post runs the existing transition (dependant repair,
`deleteAt` from the old publication date). Before deploying, count overdue
`SCHEDULED` posts with `deleteAfterHours`, with `tg-post:` dependants, and with
VP deliveries or ad placements; on 2026-12-12 production had none of the first
three and one placement in a test channel.

A lone far match inside the 6 h / 24 h window can still match a publication
with the same text. R94 settles an ordinary native schedule as
`FAILED / NATIVE_SCHEDULE_MISSING` once the deadline is at least 15 minutes
past and the original sender's lookup and complete publication history show
neither the scheduled IDs nor possible matching content. The transition retains
the accepted time and scheduled IDs for diagnosis. Partial reads, uncertain
deliveries, active claims and pending moves stay eligible for reconciliation.
Explicit managed-post sync leaves scheduled LOCAL posts alone.
The channel is read through its best account, and each account sees only its own
scheduled queue. For ordinary native posts past the 15 minutes the pass therefore
first reads the queue of each account that scheduled one (accounts in parallel,
one request per account, channel and pass), and only then the history: a post
published between the two reads is still found in the history. A post of another
account is settled only if that queue was read and holds neither its IDs nor
matching content (task 9580). Before any settlement the pass also reads the
channel since the post was created (once per channel and pass): a post moved in
Telegram itself can go out far from its slot. A partial read, or matching content
that identifies no other post, settles nothing. A connection cannot be signed in
as a different Telegram user while posts it scheduled wait in Telegram: the new
user would not see that queue.

After stored-peer resolution, MTProto operations use the peer from the entity
returned for the connected session. A stored access hash can resolve the
channel and still be rejected by scheduled queue RPCs for a different account.

The existing R89 task reports the new cause through its normal 24-hour horizon
and deduplication. Reconciliation reuses its bounded reads and wakes the report
task once per pass that settles any missed slots. At 100 channels, each proven
miss adds one conditional post update and ends that post's recurring identity
checks. The sender queues and the read since creation are extra Telegram reads only
while an overdue native post is unresolved. Idle scheduling, retention and process count are
unchanged.

**One message, one owner card (#250).** Every path that finds a message by
content or by a pasted link checks that no other post of the channel holds it:
remote sync, identity reconciliation, channel rescheduling, deletion of a native
schedule and the manual link. Remote sync and reconciliation also read the
holder again right before the write (`messageHolder`). A taken message is never
assigned: the post keeps its state, and rescheduling or deletion reports it as
failed instead of sending again or deleting the neighbour's message. Receipts of
our own sends are not checked, and there is no unique index or lock, so nothing
here can delay a publication; two writes within the same milliseconds can
therefore still collide.

## Failover between a bot and an MTProto account (task 9579)

The two transports render different requests, so their payload hashes never
match. A definite non-send (`SENDER_REFUSED`, `READY`, 408, or a 429 under the
rules below) of the only operation of a post, ordinal 0, may move to the other
transport under the claim; the journal then stores the new payload. A post with
any further operation stays on its transport, because MTProto sends the whole
post as one operation and would repeat the delivered parts. The next claim
starts with the transport that delivered a part, even if a crash left the post
without message IDs. A new payload from a sender of the same transport is
refused. An operation starts only for the sender, transport and payload it holds
at that moment. `STARTED`,
`UNKNOWN`, `BLOCKED` and `ACKED` operations never move. An account without
posting rights (`CHAT_WRITE_FORBIDDEN` in `errorMessage`) is a sender refusal.
Regression: `telegram-managed-post-sender-failover.postgres.integration.spec.ts`,
"change of transport".

## Reserve bot after a confirmed 429 (task 9163)

Plan 5.5 in code (`telegram-rate-limit-failover.ts`, dispatcher and send journal). A confirmed Bot API 429 is `REJECTED` with `retryAt`; the post waits for it unless it is an ad or VP post and, within the same claim, the pause is at least 10 seconds, the same token also got a 429 in another channel in the last minute, and the channel's one-message-per-second slot is free. Then, once per claim, only the `REJECTED`/429 operations move to the next bot; `ACKED`, `STARTED` and `UNKNOWN` operations never do, and the paused token stays paused. If the claim ends before the reserve sends anything, the operation returns to the paused bot with the same `retryAt` and time of the 429, and the next claim comes after the ordinary backoff and may choose the reserve again (task 9578); after any other hand-over it becomes `REJECTED`/408, which any sender may take. A process that dies between the hand-over and the start of the send leaves `READY`: the next claim may then ask the paused bot once, early, and gets another 429. Regressions: dispatcher spec (switch once, waits for ordinary post / unclear scope / busy slot / short pause), `telegram-managed-post-sender-failover.postgres.integration.spec.ts` (hand-over under claim, no hand-over of `STARTED`/`UNKNOWN`, deferral instead of an ambiguous error while the pause lasts).

The publisher records `FAILED` for every refused sender, while `assertManagedPostDeliveryActive` accepts only `PUBLISHING`. Before the next sender the dispatcher therefore puts the post back to `PUBLISHING`, only while its own claim is live and the post was not withdrawn (#1825).

## Rollback after an interrupted replacement

An API without `telegram-managed-post-replacement-recovery.ts` never finishes a
replacement interrupted between Telegram and the database, and such a post does
not go out. Before the rollback, and once more right after it, read:

```sql
SELECT "id", "workspaceId", "telegramChannelId", "scheduledAt",
       "deliveryClaimOwner" LIKE 'native-cancel-acked:%' AS "cancelled",
       "deliveryNextAttemptAt", "lastError"
FROM "TelegramManagedPost"
WHERE "status" = 'SCHEDULED'
  AND "deliveryClaimOwner" LIKE 'native-cancel%'
  AND "botApiConversionIntent" ->> 'replacement' = 'true'
ORDER BY "scheduledAt";
```

- No rows: roll back.
- Rows before the rollback: wait. The running API settles them within about two
  minutes; ask people not to replace posts meanwhile, and read again.
- A row that stays has `lastError`: check the queue of its sender account and the
  channel in Telegram. Roll back only after it is settled or its time is far
  enough to do the next step by hand.
- Rows after the rollback, `cancelled` true: return the post to drafts in the
  app (the old code finishes an acknowledged cancellation) and schedule it again
  for the same time.
- Rows after the rollback, `cancelled` false: the old code cannot settle them.
  Deploy the newer API again; if the time is closer than that, check Telegram
  and publish a copy by hand only if the post is in neither place.

## Rollback after Rich photo scheduling

Rich photo scheduling is forward-fix once any of these schedules exist. Keep
the additive `richSchedulePhotoIdentity` column. Production source
`0b4d84022beb97d1bb940f3564777c1ea91e0346` can still read and deliver the
prepared Rich payload, but its schedule admission compares the prepared URL
and can accept another post with the original URL at the same deadline. Use
a forward fix that retains admission compatibility. During a mixed-version
rollout, route organic schedule creation for affected channels only to
instances with the new admission code after the first Rich schedule is
created. If reverting the app is unavoidable, pause new organic schedule
creation for the affected channels until the Rich schedules finish or are
removed through the application. Continue publication workers and keep ad
and VP scheduling and delivery live.

Older conversions may have only the prepared photo. A revision taken before
conversion cannot establish the original URL when the conversion also
replaced the photo. For an organic one-photo request, admission refuses a
same-channel, same-second legacy Rich schedule with matching caption and
buttons when the original photo cannot be verified. The existing schedule
and its deadline are unaffected.

Organic Rich photo admission checks both the original and prepared URLs
for duplicate content in the same channel and second. Ads and VP retain
their ordinary stored-URL comparison. An organic queued one-photo edit
uses the same reservation through the save transaction. Rich edits
validate the caption and prepare a replacement photo before saving.
Queued and failed retryable Rich posts refuse payload edits once a send
operation has been recorded.

## Cancelling an advertising placement

`cancelPlacement` marks the cancellation (`TelegramAdPlacementCancellation`) in the Serializable
transaction that proves the placement is unpaid and unpublished, takes the post off, and only then
sets `CANCELLED`. The mark refuses payments and new links to that post; publication never reads it.
After an error `settleNativeCancellation` decides: an untouched or still queued post keeps the
placement ready; a message absent from the original sender's queue and from the complete channel
history finishes the cancellation, but only when the queue was read at least 15 seconds before the
planned time (later it may be going out); anything else leaves the mark, tells the user, and the next
attempt settles it. Regressions: `telegram-ad-placement-cancellation.postgres.integration.spec.ts`
and `telegram-managed-post-cancellation-outcome.spec.ts`.

Deleting a sale also settles an interrupted native cancellation before retrying it.
An unconfirmed outcome keeps the sale and returns 409. An acknowledged cancellation
can be consumed even after the scheduled time; an unacknowledged past schedule
remains blocked until its outcome is established.

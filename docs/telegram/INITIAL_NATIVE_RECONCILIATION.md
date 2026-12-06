# Recover a first native schedule acknowledgement

An MTProto scheduling request may be accepted remotely even when the caller
never receives its IDs. A persisted initial schedule admission is a blocking
receipt, not proof that Telegram accepted the post. Neither a timeout nor an
empty queue permits a repeated send.

## Explicit owner operation

This is a manual recovery operation, not a publication command. Use it only
with independently confirmed Telegram scheduled-message IDs for the original
publication (all parts in send order, including the complete media album).
Compare the actual remote content, formatting and media in the original
authorized account. Similar text and time alone cannot identify a publication.
The existing read-only channel recovery snapshot can assist this investigation;
it must not be treated as proof of identity from another account.

In the selected workspace, authenticate as its owner and use:

`POST /telegram-channels/:channelId/managed-posts/:postId/reconcile-initial-native-schedule`

Body: `{ "scheduledMessageIds": ["<confirmed numeric ID>", "..."] }`; send
actual positive integer strings, without duplicates (1–100 IDs). Use the
normal authenticated application transport. Do not copy tokens, session
credentials, invite hashes, or actual production identifiers into code, logs,
chat, or this document.

The operation reopens only the original account; the MTProto read checks the
actual authorized Telegram user on that connection and resolves the original
Telegram channel ID. It requires a complete scheduled queue, all supplied IDs,
exact scheduled second, visible text, and matching media kind/count/group.
File bytes cannot be identified from a local upload URL; the operator is
responsible for independent identification of the exact media items. No
automatic matching, sending, cancellation, queue import or fallback account
occurs.

The transaction revalidates the immutable admission, persisted post, exact
account, channel and booked instant before projecting the confirmed schedule.
It rejects overlapping local Telegram IDs and rolls back on any race. The
original millisecond instant is retained, and the first native schedule
admission is removed only together with that projection. Linked Direct VP
records get the schedule receipt, which the original author can subsequently
check through the existing Direct VP operation history. Folder VP continues
through its existing delivery or deletion lifecycle; the operator action does
not change a folder's status.

If the original scheduled second has elapsed, the original account is absent,
the original canonical identity was not retained in an older receipt, IDs are
missing or ambiguous, or the contents or evidence were changed, the operation
returns a conflict and leaves the receipt fenced. Matching published history by
itself does not prove an original native deadline was accepted. Escalate these
cases for evidence-based manual review; do not clear or retry them blindly.
Legacy admissions remain blocked across a rolling upgrade.

## Local verification and cost

Use only authorized private test channels and synthetic fixtures; use the
existing production publication cleanup procedure if a separate live test is
authorized. The local suite uses disposable PostgreSQL and a mocked Telegram
transport for concurrent receipt projection, changed evidence, scoping,
missing queue, exact booking time and the Direct receipt. The transport tests
verify the authorized sender before allowing a native send or a recovery read.

Initial native admission records three additional compact metadata fields
(the original Telegram chat and user IDs and exact booking instant); no
credentials, media copies, or additional timer are stored. Where sender
identity is present, one `getMe` call on the already open connection precedes
each native scheduling request (up to 100 extra identity reads for 100 new
native schedules, no additional connection). Manual reconciliation performs one
bounded queue read on a single account and one short fenced transaction; it
does not change idle behavior, Neon wake cadence, or the publication polling
lane. No production CPU, RAM or network measurements are implied by the local
tests.

## Already projected legacy native schedules

New native acknowledgements also retain the immutable original Telegram user
and chat IDs on the managed post. A connected integration can later be
reauthorized as a different user; its mutable integration ID alone cannot
authorize a cancellation. A legacy projected native row without immutable
identity remains on verification in the Folder VP exact cancellation flow.

When the workspace owner can independently establish the original account and
destination **and** the exact existing scheduled-message IDs, use:

`POST /telegram-channels/:channelId/managed-posts/:postId/verify-legacy-native-identity`

The body contains `originalTelegramUserId`, `originalTelegramChatId` and
`scheduledMessageIds`, all strings (positive numeric user and message IDs;
channel ID can use the usual Telegram numeric chat representation). These are
the originally proven identities, not guesses from current integration
metadata. The operation checks the original sender on the same read
connection, current canonical destination, stored and remote IDs, exact
scheduled second, full contents and group membership, and the unchanged
persisted schedule. Only the identity and reconciliation metadata are written.
The stored schedule, original instant, delivery status, and promotion status
are not replaced, and no send or cancellation occurs. An absent, overdue,
uncertain, or changed schedule cannot be repaired through this endpoint.

## Overdue Folder VP cancellation with uncertain published identity

If a Folder VP native cancellation was started but its acknowledgement was
lost, a generic `telegramIdVerificationStatus=VERIFIED` is not sufficient
authorization to delete a published message. Heuristic content matching can
identify the wrong Telegram message. The folder and the original
`native-cancel:folder:` claim remain blocked.

The workspace owner may submit independently confirmed **published** (not
scheduled-queue) message IDs for the exact original logical folder post:

`POST /telegram-channels/:channelId/managed-posts/:postId/reconcile-native-cancellation-publication`

Body: `{ "publishedMessageIds": ["<confirmed positive numeric ID>", "..."] }`
with every part in send order, including the complete album. Do not infer IDs
from similar text, copy IDs from a heuristic VERIFIED result without
independent evidence, or send the post again. Verify the original actual
content, formatting and media in Telegram as the operator.

The read-only remote observation checks the retained original Telegram sender
on that exact connection, the original channel, every supplied exact published
ID, and a complete bounded historical slice at the original booked second.
The direct ID read and slice must agree; the complete slice must prove the
full album/group and the post's visible content/media kind and count must
match both the logical folder post and current managed record. The check
does not discover identities by a time window or use an alternate account.

Only a nonterminal delivery in a DELETING folder with the original native
cancellation claim can accept evidence. A short PostgreSQL transaction
rechecks that claim, material, logical booking, account and destination and
refuses overlapping remote IDs. It preserves the original booked milliseconds
and claim, records the exact published identity and immutable verification
evidence, and leaves the actual deletion to the existing Folder VP
lifecycle. No send, delete or folder status transition occurs in this
operator endpoint. If exact positive evidence is absent, incomplete, changed,
or outside the booked second, retain the verification requirement. Telegram
delivery delayed beyond that exact second is not proof of the original
schedule and remains a manual review case.

There is no new timer. The owner-triggered verification performs the exact ID
lookup and a bounded historical slice on a single connection, then one
transaction. The stored evidence is one compact row, retained with its
managed post; it does not duplicate content or media.

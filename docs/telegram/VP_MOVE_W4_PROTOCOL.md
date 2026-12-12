# W4 protocol: moving a scheduled VP publication on "Test 2"

This protocol is for the owner. It decides whether moves of scheduled VP
publications may be enabled for every workspace (R1b3b). It checks the W4
case from [Publication reliability](PUBLICATION_RELIABILITY.md#moving-a-scheduled-post-by-intent):
Telegram must keep the message IDs when the date of a scheduled message is
edited, and its scheduled queue must show the new time.

Agents do not run this protocol. The owner runs it with their own live
session, on the authorized channel "Test 2" only.

## Preconditions

1. The owner merged and deployed the chain #27 → #34 → #47 → #59 → #60 → #65
   → R1b3a. The deployed version was verified in the live UI.
2. The owner confirmed that the test may run on "Test 2" now.
3. The run is outside publication windows: no scheduled ad or VP publication
   within 30 minutes before or after any step below (AGENTS.md).
4. "Test 2" has a connected MTProto account with the right to edit messages.
5. The partial index of the deploy is valid: the `indisvalid` query in
   [Publication reliability](PUBLICATION_RELIABILITY.md#moving-a-scheduled-post-by-intent)
   returns `true` (otherwise rebuild it as described there first).
6. A unique fixture marker is chosen, for example `R1-W4-<yyyymmdd>-<4 random
   characters>`. It goes into the title of every test record.

## Enable the endpoint for Test 2 only

1. Look up the ID of the workspace that owns "Test 2" (Settings → Workspace,
   or the `x-workspace-id` the web app sends).
2. In Railway, set the API service variable
   `MANAGED_POST_MOVES_WORKSPACE_IDS` to exactly that ID: no spaces, no
   quotes, no trailing comma. Any malformed value enables nobody.
3. Railway redeploys the service when a variable changes. Wait for the deploy
   and check that it is healthy. Do this outside a publication window.

**Rollback:** delete the variable, or set it to empty, and let Railway
redeploy. The endpoint then answers 403 "Moves are not enabled yet" to
everyone. Moves that were already accepted keep converging; nothing else
changes.

## Fixture

Create one VP plan in the "Test 2" workspace, titled with the marker. It has
two publications in "Test 2", both scheduled natively in Telegram:

- publication 1 at T1 = now + 60 minutes;
- publication 2 at T2 = now + 90 minutes.

Record these as they are created:

| Record | Value |
|---|---|
| Plan ID | |
| Publication 1 ID / managed post ID | |
| Publication 2 ID / managed post ID | |
| Telegram scheduled message IDs of post 1 (before) | |
| Telegram scheduled message IDs of post 2 | |
| Invite links created for the plan | |

The scheduled message IDs are in the post's `telegramScheduledMessageIds`.
In Telegram, the channel's "Scheduled messages" list shows them at T1 and T2.

## W4 check

1. Move publication 1 from T1 to T1' = now + 40 minutes:
   `PATCH /api/cross-promotion-plans/<plan>/publications/<publication 1>/times`
   with body `{"from": "<T1 ISO>", "to": "<T1' ISO>"}`. Use the owner's session
   from the browser or the protected environment. Never paste the token into a
   command line, log or chat.
   - Expected: 200. `channels[0].state` is `MOVED`, `scheduledAt` = T1'.
2. Read post 1 again (the plan page, or `GET` of the managed post):
   - `telegramScheduledMessageIds` are **exactly** the IDs recorded before;
   - `scheduledAt` = `scheduleTargetAt` = T1', `scheduleIntentError` is empty.
3. In Telegram, "Scheduled messages" of "Test 2" shows post 1 at T1' and post
   2 still at T2. No message is left at T1.
4. Error path: move publication 2 to a time less than ten minutes ahead.
   Expected: 400 `TELEGRAM_POST_INVALID_SCHEDULE`, and nothing changes in
   Telegram.

**W4 passes** when steps 1–3 hold. **W4 fails** if the IDs changed, the queue
shows another time, or a message was duplicated. Then roll back the variable
at once, record the evidence in the R1 issue, and do not start R1b3b.

## Delivery check

1. At T1 nothing is posted in "Test 2".
2. At T1' exactly one post appears (one message, or one album).
3. At T2 publication 2 appears once.

## Cleanup (AGENTS.md: production publication test cleanup)

1. Remove the published test posts and the VP plan through the normal
   application flows (end or delete the plan; delete the posts it published).
2. Revoke the invite links recorded above through the application.
3. Check that the posts are gone from "Test 2" and its scheduled list, that
   the plan no longer appears as active, and that the links are revoked.
4. If a remote deletion fails, keep the exact IDs from the table and report
   them as outstanding.
5. Roll back `MANAGED_POST_MOVES_WORKSPACE_IDS` unless the owner decides to
   keep Test 2 enabled until R1b3b.

## Record

| Step | Result | Time (UTC) | Notes |
|---|---|---|---|
| Variable set / deploy healthy | | | |
| W4.1 move accepted (200, MOVED) | | | |
| W4.2 IDs unchanged | | | |
| W4.3 queue shows T1', T2 | | | |
| W4.4 400 for a near time | | | |
| Nothing at T1, one post at T1' | | | |
| Publication 2 once at T2 | | | |
| Cleanup verified | | | |
| Variable rolled back | | | |

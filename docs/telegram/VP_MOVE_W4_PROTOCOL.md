> **Historical (R1b3b).** The allowlist variables were removed from the code, so
> setting or clearing them no longer changes anything. Moves are open to every
> workspace; to disable them, redeploy the previous release.

# W4 protocol: moving a scheduled VP publication on "Test 2"

This protocol decides whether moves of scheduled VP
publications may be enabled for every workspace (R1b3b). It checks the W4
case from [Publication reliability](PUBLICATION_RELIABILITY.md#moving-a-scheduled-post-by-intent):
Telegram must keep the message IDs when the date of a scheduled message is
edited, and its scheduled queue must show the new time.

The coordinator runs this protocol together with an agent, on the authorized
test channel "Test 2" only, with test data that carries a unique marker (the
owner delegated it and is not involved in the run). The agent drives the
browser and the requests, and records and cleans up every test record. Only
the coordinator sets and rolls back the Railway variables and confirms each
redeploy. The agent never publishes to a production channel.

## Preconditions

1. The chain #27 → #34 → #47 → #59 → #60 → #65 → R1b3a is in `main` and
   deployed, and the coordinator verified the deployed version in the live UI.
2. The coordinator confirmed that the test may run on "Test 2" now.
3. The run is outside publication windows: no scheduled ad or VP publication
   within 30 minutes before or after any step below (AGENTS.md).
4. "Test 2" has a connected MTProto account with the right to edit messages.
5. The partial index of the deploy is valid: the `indisvalid` query in
   [Publication reliability](PUBLICATION_RELIABILITY.md#moving-a-scheduled-post-by-intent)
   returns `true` (otherwise rebuild it as described there first).
6. A unique fixture marker is chosen, for example `R1-W4-<yyyymmdd>-<4 random
   characters>`. It goes into the title of every test record.

## Enable the endpoint for Test 2 only

"Test 2" lives in the production Business workspace next to real channels,
so the workspace alone is not enough: both variables are required, and a
move is refused unless every channel of the publication at that time is
listed.

1. Look up the ID of the workspace that owns "Test 2" (Settings → Workspace,
   or the `x-workspace-id` the web app sends).
2. Look up the internal channel ID of "Test 2" (the `telegramChannelId` of
   its placements in the plan, or the channel's ID in the channel list). It
   is the application's ID, not Telegram's numeric chat ID.
3. The coordinator sets two API service variables in Railway, each to exactly one ID: no
   spaces, no quotes, no trailing comma. Any malformed value enables nobody.
   - `MANAGED_POST_MOVES_WORKSPACE_IDS`: the workspace ID from step 1;
   - `MANAGED_POST_MOVES_CHANNEL_IDS`: the channel ID from step 2.
4. Railway redeploys the service when a variable changes. The coordinator
   waits for the deploy and confirms that it is healthy. Do this outside a publication window.
5. After the redeploy, check the gate before the fixture: ask to move a
   publication of another channel of the same workspace, with `to` five
   minutes from now. It must answer 403 "Moves are not enabled yet". Such a
   `to` can never be moved (it is inside the ten-minute margin), so if the
   gate were open the answer would be 400 and still nothing would change;
   stop and roll back then.

**Rollback (coordinator):** delete both variables, or set them to empty, and let Railway
redeploy. The endpoint then answers 403 "Moves are not enabled yet" to
everyone. Moves that were already accepted keep converging; nothing else
changes.

## Fixture

Create one VP plan in the "Test 2" workspace, titled with the marker. It has
two publications in "Test 2", both scheduled natively in Telegram:

- publication 1 at T1 = now + 60 minutes, deleted 2 hours after it goes out
  (feedDurationHours=2). A VP placement stores this as an absolute time: its
  `deleteAt` = T1 + 2 hours, in ISO, set when the plan is created. VP has no
  `feedDurationHours` field (that one belongs to ad sales). Two hours is not
  one of the post's 24/48/72-hour presets, so the post's `deleteAfterHours`
  stays empty, and the plan's lifecycle deletes the post at `deleteAt`;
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
   with body `{"from": "<T1 ISO>", "to": "<T1' ISO>"}`. Use the signed-in
   browser session of the web app. Never paste the token into a
   command line, log or chat.
   - Expected: 200. `channels[0].state` is `MOVED`, `scheduledAt` = T1'.
2. Read post 1 again (the plan page, or `GET` of the managed post):
   - `telegramScheduledMessageIds` are **exactly** the IDs recorded before;
   - `scheduledAt` = `scheduleTargetAt` = T1', `scheduleIntentError` is empty;
   - the plan shows publication 1 at T1' and its deletion at T1' + 2 hours
     (the deletion moves with the time).
3. In Telegram, "Scheduled messages" of "Test 2" shows post 1 at T1' and post
   2 still at T2. No message is left at T1.
4. Error path: move publication 2 to a time less than ten minutes ahead.
   Expected: 400 `TELEGRAM_POST_INVALID_SCHEDULE`, and nothing changes in
   Telegram.

**W4 passes** when steps 1–3 hold. **W4 fails** if the IDs changed, the queue
shows another time, or a message was duplicated. Then the coordinator rolls back
both variables at once; record the evidence in the R1 issue, and do not start R1b3b.

## Delivery check

1. At T1 nothing is posted in "Test 2".
2. At T1' exactly one post appears (one message, or one album).
3. At T2 publication 2 appears once.
4. Post 1 stays up until about T1' + 2 hours and is deleted then, not
   earlier.

## Cleanup (docs/agents/ENGINEERING_RULES.md: production publication test cleanup)

1. Remove the published test posts and the VP plan through the normal
   application flows (end or delete the plan; delete the posts it published).
2. Revoke the invite links recorded above through the application.
3. Check that the posts are gone from "Test 2" and its scheduled list, that
   the plan no longer appears as active, and that the links are revoked.
4. If a remote deletion fails, keep the exact IDs from the table and report
   them as outstanding.
5. The coordinator rolls back `MANAGED_POST_MOVES_WORKSPACE_IDS` and
   `MANAGED_POST_MOVES_CHANNEL_IDS`, unless it decides to keep Test 2
   enabled until R1b3b.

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

import { outcomesFromSyncSteps } from './channel-source-state';

it('records each attempted source and never stores upstream exception messages', () => {
  expect(
    outcomesFromSyncSteps([
      {
        step: 'broadcast_stats',
        status: 'failed',
        errorCode: 'BROADCAST_STATS_FAILED',
        message: 'private upstream text',
      },
      {
        step: 'historical_posts',
        status: 'success',
        errorCode: null,
        message: 'done',
      },
      {
        step: 'older_post_backfill',
        status: 'skipped',
        errorCode: null,
        message: 'no posts',
      },
    ] as never),
  ).toEqual([
    {
      source: 'syncIncludeChannelStats',
      status: 'error',
      errorCode: 'CHANNEL_STATS_FAILED',
    },
    {
      source: 'syncIncludeHistoricalPosts',
      status: 'success',
      errorCode: null,
    },
  ]);
  expect(
    outcomesFromSyncSteps([
      {
        step: 'older_post_backfill',
        status: 'skipped',
        errorCode: null,
        message: 'not available',
        metadata: { disabled: true },
      },
    ] as never),
  ).toEqual([
    {
      source: 'syncIncludeOlderPosts',
      status: 'error',
      errorCode: 'OLDER_POSTS_DISABLED',
    },
  ]);
  expect(
    outcomesFromSyncSteps([
      {
        step: 'audience_snapshot',
        status: 'skipped',
        errorCode: null,
        message: 'snapshot was skipped',
        metadata: {},
      },
    ] as never),
  ).toEqual([
    {
      source: 'syncIncludeAudienceSnapshot',
      status: 'error',
      errorCode: 'AUDIENCE_SNAPSHOT_UNAVAILABLE',
    },
  ]);
});

it('keeps partial invite visibility distinct from unavailable and full success', () => {
  expect(outcomesFromSyncSteps([{
    step: 'invite_links', status: 'partial', errorCode: null,
    message: 'partial', durationMs: 1, metadata: { inviteLinksScope: 'PARTIAL_ADMINS' },
  }])).toEqual([{
    source: 'syncIncludeInviteLinks', status: 'error', errorCode: 'INVITE_LINKS_PARTIAL',
  }]);
});

it('retains the denial reason when the entire invite directory call failed', () => {
  expect(outcomesFromSyncSteps([{
    step: 'invite_links', status: 'failed', errorCode: 'HISTORICAL_SYNC_FAILED',
    message: 'CHAT_ADMIN_REQUIRED', durationMs: 1, metadata: {},
  }])).toEqual([{
    source: 'syncIncludeInviteLinks', status: 'error', errorCode: 'CHAT_ADMIN_REQUIRED',
  }]);
});

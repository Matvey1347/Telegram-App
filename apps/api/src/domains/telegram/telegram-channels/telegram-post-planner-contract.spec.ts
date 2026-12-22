import type {
  TelegramPostPlannerApplyResult,
  TelegramPostPlannerPreviewPayload,
  TelegramPostPlannerFormat,
  TelegramPostPlannerSlot,
} from '@telegram-system/shared';
import type {
  TelegramPostPlannerApplyResult as NewApplyResult,
  TelegramPostPlannerPreviewPayload as NewPreviewPayload,
  TelegramPostPlannerFormat as NewFormat,
  TelegramPostPlannerSlot as NewSlot,
} from '../../../../../../packages/shared/src/types/telegram-post-planner';

describe('post planner public contract', () => {
  it('preserves serialized preview requests and apply results', () => {
    const request: TelegramPostPlannerPreviewPayload = {
      from: '2026-12-22',
      to: '2026-12-23',
      timezone: 'UTC',
      postGroupIds: ['group-1'],
      formatIds: ['format-1'],
      formatWeights: { 'format-1': 2 },
      limit: 1,
      rerollOffset: 3,
      excludePostIds: ['post-2'],
    };
    const result: TelegramPostPlannerApplyResult = {
      plannerRunId: 'run-1',
      preview: {
        from: '2026-12-22',
        to: '2026-12-23',
        timezone: 'UTC',
        assignments: [
          {
            postId: 'post-1',
            title: 'Post',
            currentStatus: 'DRAFT',
            currentScheduledAt: null,
            scheduledAt: '2026-12-22T10:00:00Z',
            date: '2026-12-22',
            slotId: 'slot-1',
            formatId: 'format-1',
            groupId: 'group-1',
            provenance: {
              planner: 'telegram_posts_auto_calendar',
              reason: 'matched',
              slotId: 'slot-1',
              formatId: 'format-1',
              groupId: 'group-1',
              generatedAt: '2026-12-22T09:00:00Z',
            },
          },
        ],
        summary: {
          eligiblePosts: 1,
          availableSlots: 1,
          plannedPosts: 1,
          unfilledSlots: 0,
        },
      },
      schedule: {
        action: 'SCHEDULE_SEQUENCE',
        total: 1,
        successCount: 1,
        failedCount: 0,
        skippedCount: 0,
        results: [],
      },
    };
    const newRequest: NewPreviewPayload = request;
    const newResult: NewApplyResult = result;
    const format: TelegramPostPlannerFormat = {
      id: 'format-1',
      telegramChannelId: 'channel-1',
      name: 'News',
      description: null,
      icon: null,
      position: 0,
      isActive: true,
    };
    const slot: TelegramPostPlannerSlot = {
      id: 'slot-1',
      telegramChannelId: 'channel-1',
      formatId: format.id,
      postGroupIds: ['group-1'],
      weekday: 2,
      time: '10:00',
      timezone: 'UTC',
      position: 0,
      isActive: true,
    };
    const newFormat: NewFormat = format;
    const newSlot: NewSlot = slot;
    expect(JSON.stringify([newFormat, newSlot])).toBe(
      '[{"id":"format-1","telegramChannelId":"channel-1","name":"News","description":null,"icon":null,"position":0,"isActive":true},{"id":"slot-1","telegramChannelId":"channel-1","formatId":"format-1","postGroupIds":["group-1"],"weekday":2,"time":"10:00","timezone":"UTC","position":0,"isActive":true}]',
    );
    expect(JSON.parse(JSON.stringify(newRequest))).toEqual({
      from: '2026-12-22',
      to: '2026-12-23',
      timezone: 'UTC',
      postGroupIds: ['group-1'],
      formatIds: ['format-1'],
      formatWeights: { 'format-1': 2 },
      limit: 1,
      rerollOffset: 3,
      excludePostIds: ['post-2'],
    });
    expect(JSON.stringify(newResult)).toBe(
      '{"plannerRunId":"run-1","preview":{"from":"2026-12-22","to":"2026-12-23","timezone":"UTC","assignments":[{"postId":"post-1","title":"Post","currentStatus":"DRAFT","currentScheduledAt":null,"scheduledAt":"2026-12-22T10:00:00Z","date":"2026-12-22","slotId":"slot-1","formatId":"format-1","groupId":"group-1","provenance":{"planner":"telegram_posts_auto_calendar","reason":"matched","slotId":"slot-1","formatId":"format-1","groupId":"group-1","generatedAt":"2026-12-22T09:00:00Z"}}],"summary":{"eligiblePosts":1,"availableSlots":1,"plannedPosts":1,"unfilledSlots":0}},"schedule":{"action":"SCHEDULE_SEQUENCE","total":1,"successCount":1,"failedCount":0,"skippedCount":0,"results":[]}}',
    );
  });
});

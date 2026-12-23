import type { WorkspaceJobRunContext } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';
import { CrossPromotionRescheduleJob } from './cross-promotion-reschedule-job';

type Row = Record<string, unknown> & { id: string };
type ById = { where: { id: { in: string[] } } };

const row = (id: string, channel: string, data: object): Row => ({
  id,
  telegramChannelId: channel,
  telegramChannel: { telegramChatId: `-100${channel}` },
  sourceId: 'account',
  sourceType: 'MTPROTO',
  scheduleMode: 'TELEGRAM_NATIVE',
  scheduledAt: new Date(Date.now() + 3_600_000),
  status: 'SCHEDULED',
  telegramRemoteStatus: 'SCHEDULED',
  telegramScheduledMessageIds: [],
  telegramMessageIds: [],
  imageUrls: [],
  mediaItems: [],
  ...data,
});

/** Regression #9481: what is left in the database after a VP is rescheduled. */
describe('rescheduling a plan: the managed posts that remain', () => {
  it('removes the cancelled post and keeps the one that had gone out', async () => {
    const rows = new Map(
      [
        row('pending', 'c1', { telegramScheduledMessageIds: ['11'] }),
        row('sent', 'c2', { status: 'PUBLISHED', telegramMessageIds: ['22'] }),
      ].map((item) => [item.id, item]),
    );
    const plan = {
      status: 'RESCHEDULING',
      revision: 1,
      placementPostIds: [
        { telegramChannelId: 'c1', managedPostId: 'pending' },
        { telegramChannelId: 'c2', managedPostId: 'sent' },
      ],
    };
    const prisma = {
      crossPromotionPlan: {
        findFirst: () => Promise.resolve({ ...plan }),
        updateMany: ({ data }: { data: object }) => {
          Object.assign(plan, data);
          return Promise.resolve({ count: 1 });
        },
      },
      telegramManagedPost: {
        findMany: ({ where }: ById) =>
          Promise.resolve(
            where.id.in.flatMap((id) =>
              rows.has(id) ? [{ ...rows.get(id) }] : [],
            ),
          ),
        updateMany: ({ where, data }: ById & { data: object }) => {
          where.id.in.forEach((id) => Object.assign(rows.get(id)!, data));
          return Promise.resolve({ count: where.id.in.length });
        },
      },
    };
    const remoteDeletion = new TelegramManagedPostRemoteDeletionService(
      prisma as never,
      {
        sourcesForChannel: () =>
          Promise.resolve([
            {
              sourceType: 'MTPROTO',
              sourceId: 'account',
              permissions: { canDeleteMessages: true },
            },
          ]),
      } as never,
      {
        connectedAccount: () => Promise.resolve({}),
        accountCredentials: () => ({}),
        mtprotoChannelReference: () => ({}),
      } as never,
      {
        getManagedPostMessages: () =>
          Promise.resolve({
            scheduled: [{ id: '11' }],
            published: [],
            recentPublished: [],
          }),
        deleteScheduledPost: () => Promise.resolve(),
      } as never,
      {} as never,
      { deleteMessages: () => Promise.resolve(new Map()) } as never,
    );
    // The selection policy is not under test: any source may delete here.
    Object.assign(remoteDeletion, {
      selectDeletionSource: () => ({
        sourceType: 'MTPROTO',
        sourceId: 'account',
      }),
    });
    const job =
      new (CrossPromotionRescheduleJob as unknown as new () => CrossPromotionRescheduleJob)();

    await job.run(
      {
        job: { workspaceId: 'w', actorUserId: 'u', subjectId: 'plan' },
        checkpoint: () => Promise.resolve(),
        progress: () => Promise.resolve(),
      } as unknown as WorkspaceJobRunContext,
      {
        store: new CrossPromotionPlanPlacementStore(
          prisma as never,
          {} as never,
          {} as never,
        ),
        remoteDeletion,
        posts: {
          deleteManagedPost: (_user: string, _channel: string, id: string) => {
            rows.delete(id);
            return Promise.resolve() as never;
          },
        },
        schedule: () => Promise.resolve({ status: 'SUCCEEDED' }),
      },
    );

    expect(rows.has('pending')).toBe(false);
    expect(rows.get('sent')).toMatchObject({
      status: 'PUBLISHED',
      telegramRemoteStatus: 'AUTO_DELETED',
      telegramMessageIds: ['22'],
    });
    expect(plan).toMatchObject({ status: 'DRAFT', placementPostIds: [] });
  });
});

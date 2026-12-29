/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers return any */
import { CrossPromotionScheduleJob } from './cross-promotion-schedule-job';
import { TelegramManagedPostIdentityService } from '../../telegram/telegram-channels/telegram-managed-post-identity.service';
import { TelegramManagedPostPresentationService } from '../../telegram/telegram-channels/telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from '../../telegram/telegram-channels/telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from '../../telegram/telegram-channels/telegram-managed-post-publisher.service';

it('schedules a VP job without checking a draft link target', async () => {
  let status = 'DRAFT';
  const postTable = {
    findFirst: jest.fn(({ where }: { where: { id: string } }) =>
      Promise.resolve({
        id: where.id,
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
        status: 'DRAFT',
        text: '[target](tg-post:draft)',
        imageUrls: [],
        mediaItems: [],
        buttonRows: [],
        telegramScheduledMessageIds: [],
        telegramMessageIds: [],
        updatedAt: new Date(),
      }),
    ),
    findUnique: jest.fn().mockResolvedValue({ id: 'post-1' }),
    findMany: jest.fn(({ where }: { where: { id?: { in?: string[] } } }) =>
      Promise.resolve(
        where.id?.in ? [{ id: 'draft', title: 'Draft', status: 'DRAFT' }] : [],
      ),
    ),
    update: jest.fn(({ data }: { data: { status: string } }) => {
      status = data.status;
      return Promise.resolve({ id: 'post-1', ...data });
    }),
  };
  const prisma = {
    telegramManagedPost: postTable,
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({ id: 'channel-1' }),
    },
    telegramManagedPostScheduleAdmission: {
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    telegramManagedPostSendOperation: { deleteMany: jest.fn() },
    $transaction: (work: (tx: unknown) => unknown): unknown => work(prisma),
  };
  const presentation = new TelegramManagedPostPresentationService(
    new TelegramManagedPostIdentityService(prisma as never),
  );
  const publisher = new TelegramManagedPostPublisherService(
    prisma as never,
    {} as never,
    {} as never,
    {
      sourcesForChannel: () =>
        Promise.resolve([
          {
            sourceId: 'bot',
            sourceType: 'BOT',
            permissions: { canPostMessages: true, canDeleteMessages: true },
          },
        ]),
    } as never,
    {} as never,
    {
      isProductionDeliveryRuntime: () => true,
      botTokenForSource: () => Promise.resolve('test-token'),
    } as never,
    presentation,
    { createManagedPostRevision: jest.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const publication = new TelegramManagedPostPublicationService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { workspace: () => Promise.resolve('workspace-1') } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    publisher,
  );
  const placement = {
    telegramChannelId: 'channel-1',
    managedPostId: 'post-1',
    postGroupId: 'group-1',
  };
  const store = {
    schedulingState: () =>
      Promise.resolve({
        status: 'DRAFT',
        saved: [placement],
        placements: [placement],
        statusById: new Map([['post-1', status]]),
        dto: {
          kind: 'OWN_CHANNELS',
          title: 'Promotion',
          publisherChannelIds: ['channel-1'],
          partnerChannelIds: [],
          targets: [],
          publicationPost: { title: 'Post', text: '[target](tg-post:draft)' },
          scheduledAt: '2100-01-01T10:00:00.000Z',
        },
      }),
    holdsDraft: () => Promise.resolve(true),
    saveDraftPlacements: () => Promise.resolve(true),
  };
  const job = new CrossPromotionScheduleJob(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const result = await job.run(
    {
      job: {
        id: 'job-1',
        workspaceId: 'workspace-1',
        actorUserId: 'user-1',
        subjectId: 'plan-1',
      },
      checkpoint: () => Promise.resolve(undefined),
      progress: () => Promise.resolve(undefined),
    } as never,
    {
      store,
      validate: () => Promise.resolve(undefined),
      groups: {},
      posts: {
        scheduleManagedPost: publication.scheduleManagedPost.bind(publication),
      },
      notifyScheduled: () => Promise.resolve(undefined),
    } as never,
  );
  expect(result).toEqual({ status: 'SUCCEEDED' });
  expect(status).toBe('SCHEDULED');
  expect(postTable.findFirst).not.toHaveBeenCalledWith(
    expect.objectContaining({ select: { text: true, status: true } }),
  );
  expect(postTable.findMany).not.toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ id: { in: ['draft'] } }),
    }),
  );
});

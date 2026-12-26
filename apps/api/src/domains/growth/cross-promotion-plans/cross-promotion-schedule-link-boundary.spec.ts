import { world } from './cross-promotion-schedule-job.fixture';
import { TelegramManagedPostIdentityService } from '../../telegram/telegram-channels/telegram-managed-post-identity.service';
import { TelegramManagedPostPresentationService } from '../../telegram/telegram-channels/telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from '../../telegram/telegram-channels/telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from '../../telegram/telegram-channels/telegram-managed-post-publisher.service';

it('schedules a VP job without checking a draft link target', async () => {
  const h = world(['channel-1'], {
    title: 'Post',
    text: '[target](tg-post:draft)',
  });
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
      h.posts[0].status = data.status;
      return Promise.resolve({ ...h.posts[0], ...data });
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
      sourcesForChannel: async () => [
        {
          sourceId: 'bot',
          sourceType: 'BOT',
          permissions: { canPostMessages: true, canDeleteMessages: true },
        },
      ],
    } as never,
    {} as never,
    {
      isProductionDeliveryRuntime: () => true,
      botTokenForSource: async () => 'test-token',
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
    { workspace: async () => 'workspace-1' } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    publisher,
  );
  h.scheduleManagedPost.mockImplementation(
    (user, channel, postId, dto) =>
      publication.scheduleManagedPost(user, channel, postId, dto) as never,
  );
  await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
  expect(h.posts[0].status).toBe('SCHEDULED');
  expect(postTable.findFirst).not.toHaveBeenCalledWith(
    expect.objectContaining({ select: { text: true, status: true } }),
  );
  expect(postTable.findMany).not.toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ id: { in: ['draft'] } }),
    }),
  );
});

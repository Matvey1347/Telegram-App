import { replaceScheduledPost } from './telegram-managed-post-replacement';

it('does not replace a scheduled target referenced by another scheduled post', async () => {
  const scheduledAt = new Date(Date.now() + 3_600_000);
  const publishManagedPost = jest.fn();
  const prisma = {
    telegramManagedPost: {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce({
          id: 'target',
          status: 'SCHEDULED',
          scheduledAt,
          telegramScheduledMessageIds: [],
        })
        .mockResolvedValueOnce({ id: 'target' }),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'source',
          title: 'Dependent post',
          text: '[target](tg-post:target)',
        },
      ]),
    },
  };
  await expect(
    replaceScheduledPost(
      {
        prisma: prisma as never,
        support: { workspace: () => Promise.resolve('workspace') },
        publisher: { publishManagedPost } as never,
        revisions: {} as never,
        groups: {} as never,
        cancelScheduled: jest.fn(),
      },
      'user',
      'channel',
      'target',
      {
        draftId: 'draft',
        draftUpdatedAt: new Date().toISOString(),
        scheduledAt: scheduledAt.toISOString(),
      },
    ),
  ).rejects.toThrow('Dependent post');
  expect(publishManagedPost).not.toHaveBeenCalled();
});

it('does not replace a scheduled post with a draft whose target is a draft', async () => {
  const scheduledAt = new Date(Date.now() + 3_600_000);
  const publishManagedPost = jest.fn();
  const prisma = {
    telegramManagedPost: {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce({
          id: 'old',
          status: 'SCHEDULED',
          scheduledAt,
          telegramScheduledMessageIds: [],
        })
        .mockResolvedValueOnce({ id: 'old' })
        .mockResolvedValueOnce({
          id: 'draft',
          text: '[target](tg-post:target)',
        }),
      findMany: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { id: 'target', title: 'Target draft', status: 'DRAFT' },
        ]),
    },
  };
  await expect(
    replaceScheduledPost(
      {
        prisma: prisma as never,
        support: { workspace: () => Promise.resolve('workspace') },
        publisher: { publishManagedPost } as never,
        revisions: {} as never,
        groups: {} as never,
        cancelScheduled: jest.fn(),
      },
      'user',
      'channel',
      'old',
      {
        draftId: 'draft',
        draftUpdatedAt: new Date().toISOString(),
        scheduledAt: scheduledAt.toISOString(),
      },
    ),
  ).rejects.toThrow('Target draft');
  expect(publishManagedPost).not.toHaveBeenCalled();
});

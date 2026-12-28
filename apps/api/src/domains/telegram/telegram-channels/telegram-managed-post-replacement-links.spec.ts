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
        brand: jest.fn(),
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
        brand: jest.fn(),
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

it('gives the draft the channel ending before the old post is cancelled', async () => {
  const scheduledAt = new Date(Date.now() + 3_600_000);
  const draftUpdatedAt = new Date(Date.now() - 60_000);
  const brandedAt = new Date();
  const steps: string[] = [];
  const brand = jest.fn(() => {
    steps.push('brand');
    return Promise.resolve(brandedAt);
  });
  const publishManagedPost = jest.fn(() => {
    steps.push('publish');
    return Promise.resolve({ id: 'draft' });
  });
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
        .mockResolvedValueOnce({ id: 'draft', text: 'Plain draft' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  await replaceScheduledPost(
    {
      prisma: prisma as never,
      support: { workspace: () => Promise.resolve('workspace') },
      publisher: { publishManagedPost } as never,
      brand,
      revisions: {} as never,
      groups: {} as never,
      cancelScheduled: jest.fn(),
    },
    'user',
    'channel',
    'old',
    {
      draftId: 'draft',
      draftUpdatedAt: draftUpdatedAt.toISOString(),
      scheduledAt: scheduledAt.toISOString(),
    },
  );
  expect(steps).toEqual(['brand', 'publish']);
  expect(brand).toHaveBeenCalledWith({
    workspaceId: 'workspace',
    channelId: 'channel',
    postId: 'draft',
    actorUserId: 'user',
    reviewedUpdatedAt: draftUpdatedAt,
  });
  expect((publishManagedPost.mock.calls[0] as unknown[])[8]).toMatchObject({
    expectedUpdatedAt: brandedAt,
  });
});

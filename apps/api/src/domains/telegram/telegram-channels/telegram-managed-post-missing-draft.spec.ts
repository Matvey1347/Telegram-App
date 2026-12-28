import { Prisma } from '@prisma/client';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';

function setup() {
  const post = {
    id: 'post',
    workspaceId: 'workspace',
    telegramChannelId: 'channel',
    origin: 'SYSTEM',
    status: 'SCHEDULED',
    scheduleMode: 'TELEGRAM_NATIVE',
    telegramRemoteStatus: 'MISSING',
    telegramIdVerificationStatus: 'MISSING',
    telegramLinkSource: 'AUTO',
    sourceType: 'MTPROTO',
    sourceId: 'sender',
    telegramScheduledMessageIds: ['192'],
    telegramMessageIds: [],
    telegramMessageUrls: [],
    telegramChannel: { telegramChatId: '42' },
    deliveryClaimOwner: null,
    deliveryAttemptCount: 0,
    scheduleTargetAt: null,
    publishedAt: null,
    text: 'Announcement for next week',
    imageUrls: ['https://example.test/notice.jpg'],
    mediaItems: [],
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-02T10:00:00Z'),
    scheduledAt: new Date('2026-12-08T10:00:00Z'),
    publicationSlotId: 'original-slot',
  };
  let current = { ...post };
  const persist = jest.fn(
    async ({
      where,
      data,
    }: {
      where: typeof post;
      data: Partial<typeof post>;
    }) => {
      if (where.updatedAt !== current.updatedAt || current.deliveryClaimOwner)
        throw new Prisma.PrismaClientKnownRequestError('Changed', {
          code: 'P2025',
          clientVersion: 'test',
        });
      current = { ...current, ...data };
      return current;
    },
  );
  const duplicates = jest.fn().mockResolvedValue([]);
  const prisma = {
    telegramManagedPost: {
      findFirst: async () => ({ ...current }),
      findUnique: async () => ({ ...current }),
      findMany: duplicates,
      update: persist,
    },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(prisma),
  };
  const queue = jest.fn().mockResolvedValue([]);
  const history = jest
    .fn()
    .mockResolvedValue({ recentPublishedComplete: true, recentPublished: [] });
  const revision = jest.fn();
  const service = new TelegramManagedPostPublicationService(
    prisma as never,
    { getScheduledHistory: queue, getManagedPostMessages: history } as never,
    {} as never,
    {} as never,
    {
      connectedAccount: async () => ({}),
      accountCredentials: () => ({}),
      mtprotoChannelReference: () => post.telegramChannel,
    } as never,
    { workspace: async () => post.workspaceId } as never,
    {} as never,
    { createManagedPostRevision: revision } as never,
    {} as never,
    { attachManagedPostIcons: async (posts: unknown) => posts } as never,
    {} as never,
  );
  const cancel = jest
    .spyOn(service, 'cancelScheduledManagedPost')
    .mockRejectedValue(new Error('Cancellation attempted'));
  const recover = () =>
    service.returnManagedPostToDraft(
      'actor',
      post.telegramChannelId,
      post.id,
      true,
    );
  return {
    post,
    service,
    recover,
    queue,
    history,
    persist,
    revision,
    cancel,
    duplicates,
    race: () => {
      current.updatedAt = new Date();
    },
  };
}

describe('return to drafts a post chosen by its time', () => {
  it('cancels nothing when a person moved the post meanwhile', async () => {
    const { service, post, cancel, persist } = setup();
    const withdraw = (expected: Date) =>
      service.returnManagedPostToDraft('actor', 'channel', 'post', false, expected);
    await expect(withdraw(new Date(+post.scheduledAt - 60_000))).rejects.toThrow(
      'The post was moved to another time',
    );
    expect(cancel).not.toHaveBeenCalled();
    await expect(withdraw(post.scheduledAt)).rejects.toThrow('Cancellation attempted');
    expect(persist).not.toHaveBeenCalled();
  });
});

describe('return a confirmed missing native schedule to drafts', () => {
  it('retains the content and audits the old slot without cancellation, including on retry', async () => {
    const { post, recover, revision, cancel, persist, queue } = setup();
    const expected = {
      status: 'DRAFT',
      text: post.text,
      imageUrls: post.imageUrls,
      scheduledAt: null,
    };
    await expect(recover()).resolves.toMatchObject(expected);
    expect(revision).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        scheduledAt: post.scheduledAt,
        telegramScheduledMessageIds: ['192'],
        lastTelegramSyncNote: expect.stringContaining('original-slot'),
      }),
      'before_return_missing_native_to_draft',
      'actor',
      true,
    );
    await expect(recover()).resolves.toMatchObject(expected);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(queue).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });

  it.each([
    'incomplete',
    'history error',
    'live queue',
    'matching history',
    'replacement',
    'draft',
    'revision race',
  ])('refuses a change when evidence is %s', async (scenario) => {
    const test = setup();
    if (scenario === 'incomplete')
      test.history.mockResolvedValue({ recentPublishedComplete: false });
    if (scenario === 'history error')
      test.history.mockRejectedValue(new Error('TIMEOUT'));
    if (scenario === 'live queue')
      test.queue.mockResolvedValue([{ id: '192', text: '' }]);
    if (scenario === 'matching history')
      test.history.mockResolvedValue({
        recentPublishedComplete: true,
        recentPublished: [{ text: test.post.text, hasMedia: true }],
      });
    if (scenario === 'replacement' || scenario === 'draft')
      test.duplicates.mockResolvedValue([
        {
          text: test.post.text,
          status: scenario === 'draft' ? 'DRAFT' : 'SCHEDULED',
        },
      ]);
    if (scenario === 'revision race')
      test.history.mockImplementation(async () => {
        test.race();
        return { recentPublishedComplete: true, recentPublished: [] };
      });
    await expect(test.recover()).rejects.toMatchObject({ status: 409 });
    expect(test.persist).toHaveBeenCalledTimes(
      scenario === 'revision race' ? 1 : 0,
    );
    if (scenario !== 'revision race')
      expect(test.revision).not.toHaveBeenCalled();
    expect(test.cancel).not.toHaveBeenCalled();
  });
});

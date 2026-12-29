// STRUCT-09: pins the exact write of a return to draft, seen through the
// publication facade, across the move into ManagedPostCancellationService.
import { Prisma } from '@prisma/client';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';

it('refuses to return a target to drafts while a scheduled post links to it', async () => {
  const cancel = jest.fn();
  const prisma = {
    telegramManagedPost: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'target', status: 'SCHEDULED' }),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'dependent',
          title: 'Dependent post',
          text: '[target](tg-post:target)',
        },
      ]),
    },
  };
  const service = new TelegramManagedPostPublicationService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { workspace: () => Promise.resolve('ws') } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  jest.spyOn(service, 'cancelScheduledManagedPost').mockImplementation(cancel);

  await expect(
    service.returnManagedPostToDraftForUser('user', 'channel', 'target'),
  ).rejects.toThrow('Dependent post');
  expect(cancel).not.toHaveBeenCalled();
});

it('returns a scheduled group post to draft in one guarded write', async () => {
  const post = {
    id: 'post',
    status: 'SCHEDULED',
    scheduledAt: new Date('2030-01-01T10:00:00Z'),
    sourceId: 'source',
    groupId: 'group',
    telegramScheduledMessageIds: ['7'],
    updatedAt: new Date('2029-12-01T00:00:00Z'),
  };
  const canonical = { id: 'post', status: 'DRAFT' };
  const findMany = jest.fn().mockResolvedValue([]);
  const update = jest.fn<Promise<object>, [Record<string, unknown>]>(() =>
    Promise.resolve({ id: 'post' }),
  );
  const prisma: Record<string, unknown> = {
    telegramManagedPost: {
      findFirst: () => Promise.resolve(post),
      findMany,
      findUnique: () => Promise.resolve(canonical),
      update,
    },
  };
  const $transaction = jest.fn(
    (...[run]: [(tx: unknown) => Promise<object>, object?]) => run(prisma),
  );
  prisma.$transaction = $transaction;
  const normalizePostGroupNumbering = jest.fn();
  const service = new TelegramManagedPostPublicationService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { workspace: () => Promise.resolve('ws') } as never,
    {} as never,
    { createManagedPostRevision: jest.fn() } as never,
    { normalizePostGroupNumbering } as never,
    { attachManagedPostIcons: (posts: unknown[]) => posts } as never,
    {} as never,
  );
  jest.spyOn(service, 'cancelScheduledManagedPost').mockResolvedValue('claim');

  await expect(
    service.returnManagedPostToDraft('user', 'channel', 'post'),
  ).resolves.toBe(canonical);
  expect(findMany).not.toHaveBeenCalled();

  const [write] = update.mock.calls[0];
  expect(write.where).toStrictEqual({
    id: 'post',
    workspaceId: 'ws',
    telegramChannelId: 'channel',
    status: 'SCHEDULED',
    scheduledAt: post.scheduledAt,
    sourceId: 'source',
    telegramScheduledMessageIds: { equals: ['7'] },
    deliveryClaimOwner: 'claim',
  });
  expect(write.data).toStrictEqual({
    status: 'DRAFT',
    deliveryClaimOwner: null,
    deliveryClaimExpiresAt: null,
    // A replacement interrupted earlier leaves no intent on the draft (9931).
    botApiConversionIntent: Prisma.DbNull,
    deliveryNextAttemptAt: null,
    telegramRemoteStatus: 'NONE',
    scheduledAt: null,
    // A move asked for before the return must not outlive the schedule.
    scheduleTargetAt: null,
    scheduleCheckAt: null,
    scheduleIntentError: null,
    scheduleIntentTimes: [],
    scheduleIntentRevision: { increment: 1 },
    scheduleMode: null,
    publicationSlotId: null,
    publishedAt: null,
    telegramScheduledMessageIds: [],
    telegramMessageIds: [],
    telegramMessageUrls: [],
    telegramIdVerificationStatus: 'UNVERIFIED',
    telegramLinkSource: 'AUTO',
    telegramIdVerifiedAt: null,
    telegramIdLastCheckedAt: null,
    sourceType: null,
    sourceId: null,
    publishMode: null,
    lastError: null,
    lastTelegramSyncedAt: expect.any(Date) as Date,
    lastTelegramSyncNote:
      'Scheduled Telegram post was cancelled and returned to draft from the editor.',
  });
  expect(normalizePostGroupNumbering).toHaveBeenCalledWith(prisma, 'group');
  expect($transaction.mock.calls[0][1]).toBeUndefined();
});

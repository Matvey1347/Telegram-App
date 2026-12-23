import { randomUUID } from 'node:crypto';
import { publishTelegramPost } from '@api/telegram/shared/mtproto/telegram-mtproto-publish-post';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import {
  releaseRefusedScheduleAdmission,
  releaseUnconfirmedScheduleAdmission,
} from './telegram-managed-post-schedule-admission-release';

type IdWrite = {
  where: {
    telegramScheduledMessageIds?: { equals?: string[]; isEmpty?: boolean };
  };
  data: object;
};

/** In-memory post and admission tables around the real MTProto publish flow. */
function scheduleHarness() {
  const channel = { id: randomUUID(), telegramChatId: '-100123' };
  const post = {
    id: randomUUID(),
    workspaceId: randomUUID(),
    telegramChannelId: channel.id,
    status: 'DRAFT',
    text: 'Hello',
    buttonRows: [],
    telegramMessageIds: [],
    telegramScheduledMessageIds: [],
    sourceId: randomUUID(),
    imageUrls: [],
    mediaItems: [],
    groupId: null,
    updatedAt: new Date(),
  };
  const admissions = new Map<string, string | undefined>();
  const beforeAdmitted = jest.fn<Promise<void>, []>().mockResolvedValue();
  const prisma = {
    telegramManagedPost: {
      findFirst: () => Promise.resolve({ ...post }),
      findUnique: () => Promise.resolve({ ...post }),
      findUniqueOrThrow: () => Promise.resolve({ ...post }),
      findMany: () => Promise.resolve([]),
      update: ({
        where,
        data,
      }: {
        where?: { telegramScheduledMessageIds?: { equals: string[] } };
        data: object;
      }) => {
        const fence = where?.telegramScheduledMessageIds?.equals;
        if (fence && String(fence) !== String(post.telegramScheduledMessageIds))
          return Promise.reject(new Error('Record to update not found'));
        return Promise.resolve(Object.assign(post, data));
      },
      updateMany: jest.fn(({ where, data }: IdWrite) => {
        const ids = where.telegramScheduledMessageIds;
        const stored = String(post.telegramScheduledMessageIds);
        if (ids && stored !== String(ids.equals ?? []))
          return Promise.resolve({ count: 0 });
        Object.assign(post, data);
        return Promise.resolve({ count: 1 });
      }),
    },
    telegramManagedPostScheduleAdmission: {
      create: async ({
        data,
      }: {
        data: { postId: string; sourceId?: string };
      }) => {
        if (admissions.has(data.postId)) throw new Error('admission is held');
        await beforeAdmitted();
        admissions.set(data.postId, data.sourceId);
      },
      // Lazy like a Prisma promise: a failed batch never reaches it.
      deleteMany: ({ where }: { where: { postId: string } }) => ({
        then: (done: () => void) => {
          admissions.delete(where.postId);
          done();
        },
      }),
    },
    telegramChannel: { findFirst: () => Promise.resolve(channel) },
    $transaction: (work: unknown): unknown =>
      typeof work === 'function'
        ? (work as (tx: unknown) => unknown)(prisma)
        : (work as PromiseLike<unknown>[]).reduce<Promise<unknown>>(
            (done, operation) => done.then(() => operation),
            Promise.resolve(),
          ),
  };
  const sendText = jest
    .fn<Promise<{ id: number }>, []>()
    .mockResolvedValue({ id: 7 });
  const mtproto = {
    publishPost: (params: Parameters<typeof publishTelegramPost>[1]) =>
      publishTelegramPost(
        {
          create: () => Promise.resolve({} as never),
          close: () => Promise.resolve(),
          resolve: () => Promise.resolve({ entity: {}, peer: {} }),
          parse: (text: string) => ({ text, entities: [] }),
          sendText,
        } as never,
        params,
      ),
  };
  const source = {
    sourceType: 'MTPROTO',
    sourceId: post.sourceId,
    permissions: { canPostMessages: true, canDeleteMessages: true },
  };
  const publisher = new TelegramManagedPostPublisherService(
    prisma as never,
    { forPost: () => jest.fn() } as never,
    mtproto as never,
    { sourcesForChannel: () => Promise.resolve([source]) } as never,
    {} as never,
    {
      connectedAccount: () => Promise.resolve({ id: post.sourceId }),
      accountCredentials: () => ({}),
      mtprotoChannelReference: () => channel,
      isCapabilityStale: () => false,
    } as never,
    {
      resolveInternalPostLinksForPublish: () => Promise.resolve(post.text),
      renderManagedPostText: () => ({
        html: 'Hello',
        textHtmlParts: ['Hello'],
        publishMode: 'TEXT_ONLY',
      }),
    } as never,
    { createManagedPostRevision: () => Promise.resolve() } as never,
    {} as never,
    { persistImageUrls: () => Promise.resolve([]) } as never,
    {} as never,
    {} as never,
  );
  const schedule = (inMs = 3_600_000) =>
    publisher.publishManagedPost(
      post.workspaceId,
      channel.id,
      post.id,
      new Date(Date.now() + inMs),
    );
  return { post, prisma, admissions, beforeAdmitted, sendText, schedule };
}

const rpcError = (errorMessage: string) =>
  Object.assign(new Error(errorMessage), { code: 400, errorMessage });

describe('schedule admission after a failed native schedule', () => {
  it.each(['SCHEDULE_TOO_MUCH', 'MEDIA_INVALID'])(
    'is released after %s, so the post can be scheduled again',
    async (refusal) => {
      const h = scheduleHarness();
      h.sendText.mockRejectedValueOnce(rpcError(refusal));

      await expect(h.schedule()).rejects.toThrow();
      expect(h.admissions.size).toBe(0);

      await h.schedule();
      expect(h.post.status).toBe('SCHEDULED');
      expect(h.sendText).toHaveBeenCalledTimes(2);
    },
  );

  it('is released when the schedule time elapses before the send', async () => {
    const h = scheduleHarness();
    h.beforeAdmitted.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 80)),
    );

    await expect(h.schedule(30)).rejects.toThrow('schedule time elapsed');

    expect(h.sendText).not.toHaveBeenCalled();
    expect(h.admissions.size).toBe(0);
  });

  it('is held after a timeout with an unknown outcome', async () => {
    const h = scheduleHarness();
    h.sendText.mockRejectedValueOnce(new Error('TIMEOUT'));

    await expect(h.schedule()).rejects.toThrow('TIMEOUT');

    expect(h.admissions.get(h.post.id)).toBe(h.post.sourceId);
    await expect(h.schedule()).rejects.toThrow();
    expect(h.sendText).toHaveBeenCalledTimes(1);
  });
});

describe('a native schedule whose result save expires after the send', () => {
  const expired = () => new Error('Transaction already closed: expired');

  /** Admission commits; every later interactive transaction times out. */
  function expiringHarness() {
    const h = scheduleHarness();
    const run = h.prisma.$transaction;
    h.prisma.$transaction = (work) => {
      if (typeof work === 'function' && h.sendText.mock.calls.length)
        throw expired();
      return run(work);
    };
    return h;
  }

  it.each([
    ['', 0],
    [' after the first ID write fails too', 1],
  ])('keeps the scheduled message ID%s', async (_, failedWrites) => {
    const h = expiringHarness();
    for (let i = 0; i < failedWrites; i += 1)
      h.prisma.telegramManagedPost.updateMany.mockRejectedValueOnce(expired());

    await h.schedule();

    expect(h.post).toMatchObject({
      status: 'SCHEDULED',
      telegramRemoteStatus: 'SCHEDULED',
      scheduleMode: 'TELEGRAM_NATIVE',
      telegramScheduledMessageIds: ['7'],
    });
    expect(h.admissions.size).toBe(0);
    expect(h.sendText).toHaveBeenCalledTimes(1);
  });

  it('replaces IDs left over from an earlier attempt', async () => {
    const h = expiringHarness();
    Object.assign(h.post, {
      status: 'FAILED',
      telegramScheduledMessageIds: ['3'],
    });

    await h.schedule();

    expect(h.post).toMatchObject({
      status: 'SCHEDULED',
      telegramScheduledMessageIds: ['7'],
    });
    expect(h.sendText).toHaveBeenCalledTimes(1);
  });

  it('saves the ID later when both writes fail, without recording FAILED', async () => {
    jest.useFakeTimers();
    const h = expiringHarness();
    h.prisma.telegramManagedPost.updateMany
      .mockRejectedValueOnce(expired())
      .mockRejectedValueOnce(expired())
      .mockRejectedValueOnce(expired());

    await expect(h.schedule()).rejects.toThrow('do not send it again');
    expect(h.post.status).toBe('DRAFT');
    expect(h.admissions.size).toBe(1);
    await expect(h.schedule()).rejects.toThrow();

    await jest.advanceTimersByTimeAsync(60_000);
    expect(h.post).toMatchObject({
      status: 'SCHEDULED',
      telegramScheduledMessageIds: ['7'],
    });
    expect(h.admissions.size).toBe(0);
    expect(h.sendText).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('releases the admission with the ID, before the projection ends', async () => {
    const h = scheduleHarness();
    const run = h.prisma.$transaction;
    // The process stops while the projection is still running.
    h.prisma.$transaction = (work) =>
      typeof work === 'function' && h.sendText.mock.calls.length
        ? new Promise(() => undefined)
        : run(work);

    void h.schedule();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(h.post.telegramScheduledMessageIds).toEqual(['7']);
    expect(h.admissions.size).toBe(0);
  });

  it('leaves a newer schedule alone when the old projection runs late', async () => {
    const h = scheduleHarness();
    const run = h.prisma.$transaction;
    h.prisma.$transaction = (work) => {
      // A newer attempt replaces the IDs and holds its own admission.
      if (typeof work === 'function' && h.sendText.mock.calls.length) {
        Object.assign(h.post, { telegramScheduledMessageIds: ['9'] });
        h.admissions.set(h.post.id, 'newer-attempt');
      }
      return run(work);
    };

    await h.schedule();

    expect(h.post.telegramScheduledMessageIds).toEqual(['9']);
    expect(h.admissions.get(h.post.id)).toBe('newer-attempt');
  });
});

describe('owner check of a held schedule admission', () => {
  function check({
    inMs = 3_600_000,
    ageMs = 600_000,
    queued = [] as string[],
    published = [] as string[],
    ownedByOthers = [] as string[],
    sender = 'sender-of-the-attempt' as string | null,
    unchanged = 1,
  }) {
    const at = new Date(Math.floor((Date.now() + inMs) / 1_000) * 1_000);
    const message = (id: string) => ({ id, date: at.toISOString() });
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    const connectedAccount = jest.fn().mockResolvedValue({});
    const prisma = {
      $transaction: (work: (tx: unknown) => unknown) => work(prisma),
      telegramManagedPostScheduleAdmission: {
        findUnique: () =>
          Promise.resolve({
            scheduledAt: at,
            sourceId: sender,
            createdAt: new Date(Date.now() - ageMs),
            post: {
              status: 'FAILED',
              telegramScheduledMessageIds: [],
              telegramMessageIds: [],
              deliveryClaimOwner: null,
            },
          }),
        deleteMany,
      },
      telegramManagedPost: {
        updateMany: () => Promise.resolve({ count: unchanged }),
        findMany: () =>
          Promise.resolve([
            {
              telegramScheduledMessageIds: ownedByOthers,
              telegramMessageIds: ownedByOthers,
            },
          ]),
      },
    };
    const run = releaseUnconfirmedScheduleAdmission({
      prisma: prisma as never,
      mtproto: {
        getScheduledHistory: () => Promise.resolve(queued.map(message)),
        getManagedPostMessages: () =>
          Promise.resolve({
            recentPublished: published.map(message),
            recentPublishedComplete: true,
          }),
      } as never,
      access: {
        connectedAccount,
        accountCredentials: () => ({}),
        mtprotoChannelReference: () => ({}),
      } as never,
      workspaceId: randomUUID(),
      channelId: randomUUID(),
      postId: randomUUID(),
    });
    return { run, deleteMany, connectedAccount };
  }

  it.each([
    ['an empty queue', {}],
    ['only another post at that time', { queued: ['5'], ownedByOthers: ['5'] }],
    ['a due post absent from queue and channel', { inMs: -600_000 }],
  ])('releases with %s', async (_, remote) => {
    const h = check(remote);
    await h.run;
    expect(h.deleteMany).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an unowned queued message', { queued: ['5'] }],
    ['an unowned published message', { inMs: -600_000, published: ['9'] }],
    ['a send that may still be running', { ageMs: 5_000 }],
    ['a post claimed or changed during the check', { unchanged: 0 }],
  ])('keeps it with %s', async (_, remote) => {
    const h = check(remote);
    await expect(h.run).rejects.toThrow();
    expect(h.deleteMany).not.toHaveBeenCalled();
  });

  it('reads the queue of the recorded sender', async () => {
    const h = check({});
    await expect(h.run).resolves.toBe(true);
    const read = h.connectedAccount.mock.calls as unknown[][];
    expect(read.map((call) => call[2])).toEqual(['sender-of-the-attempt']);
  });

  it('keeps an admission whose sender was never recorded', async () => {
    const h = check({ sender: null });
    await expect(h.run).rejects.toThrow('sender');
    expect(h.deleteMany).not.toHaveBeenCalled();
  });
});

describe('a deadline that beats the admission transaction', () => {
  it('does not hold the caller and releases once it commits', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    let commit!: () => void;
    const admission = new Promise<void>((resolve) => (commit = resolve));

    await releaseRefusedScheduleAdmission(
      { telegramManagedPostScheduleAdmission: { deleteMany } } as never,
      randomUUID(),
      admission,
      false,
      { explicitRejected: true, errorCode: 408 },
    );
    expect(deleteMany).not.toHaveBeenCalled();

    commit();
    await admission;
    expect(deleteMany).toHaveBeenCalledTimes(1);
  });
});

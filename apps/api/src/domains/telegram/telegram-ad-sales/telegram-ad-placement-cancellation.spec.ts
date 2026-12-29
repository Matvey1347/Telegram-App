import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { cancelPlacement } from './telegram-ad-placement-cancellation';

type Outcome = 'DELETED' | 'REMOVED' | 'STANDS' | 'UNKNOWN';

/** One stored placement; the log keeps the order of what happened to it and to its post. */
function setup(
  stored: object = {},
  telegram: {
    deletePost?: () => Promise<unknown>;
    outcome?: Outcome;
    neededBy?: string;
  } = {},
) {
  const row = {
    id: 'p',
    telegramChannelId: 'c',
    status: 'SCHEDULED',
    managedPostId: 'post' as string | null,
    publishedAt: null as Date | null,
    scheduledManagedAt: new Date() as Date | null,
    paymentAllocations: [],
    cancellation: null as { owner: string; retryAfter: Date } | null,
    ...stored,
  };
  const log: string[] = [];
  const telegramAdSalePlacement = {
    findFirst: jest.fn(({ where }: { where: { id: unknown } }) =>
      Promise.resolve(
        where.id === 'p'
          ? { ...row }
          : telegram.neededBy
            ? { id: telegram.neededBy }
            : null,
      ),
    ),
    findUniqueOrThrow: jest.fn(() => Promise.resolve({ ...row })),
    updateMany: jest.fn(
      (args: { where: { status: string }; data: Partial<typeof row> }) => {
        if (args.where.status !== row.status || row.publishedAt)
          return Promise.resolve({ count: 0 });
        Object.assign(row, args.data);
        log.push(`status ${row.status}`);
        return Promise.resolve({ count: 1 });
      },
    ),
  };
  const mark = (cancellation: typeof row.cancellation, entry: string) => () => {
    row.cancellation = cancellation;
    log.push(entry);
    return Promise.resolve({ count: 1 });
  };
  const telegramAdPlacementCancellation = {
    upsert: jest.fn(
      ({ create }: { create: NonNullable<typeof row.cancellation> }) =>
        mark(create, 'started')(),
    ),
    delete: jest.fn(mark(null, 'finished')),
    deleteMany: jest.fn(mark(null, 'released')),
    updateMany: jest.fn(({ data }: { data: { retryAfter: Date } }) => {
      Object.assign(row.cancellation!, data);
      log.push('left unfinished');
      return Promise.resolve({ count: 1 });
    }),
  };
  const tx = { telegramAdSalePlacement, telegramAdPlacementCancellation };
  const prisma = {
    ...tx,
    $transaction: jest.fn((run: (client: unknown) => unknown) =>
      Promise.resolve(run(tx)),
    ),
  };
  const deleteManagedPost = jest.fn(() => {
    log.push('delete post');
    return telegram.deletePost ? telegram.deletePost() : Promise.resolve({});
  });
  const settleNativeCancellation = jest.fn(() =>
    Promise.resolve(telegram.outcome ?? 'STANDS'),
  );
  const operations = {
    prisma,
    workspace: () => Promise.resolve('w'),
    invalidateAvailabilityCache: jest.fn(),
    appendPlacementFinancials: (placement: unknown) => placement,
    mapPlacement: (placement: unknown) => placement,
    telegramManagedPostMoveService: { deleteManagedPost },
    telegramManagedPostPublicationService: { settleNativeCancellation },
  };
  const cancel = () => cancelPlacement(operations as never, 'u', 's', 'p');
  return {
    row,
    log,
    cancel,
    prisma,
    deleteManagedPost,
    settleNativeCancellation,
    operations,
  };
}

describe('cancelPlacement', () => {
  it('takes the unpublished post off first and only then cancels the placement', async () => {
    const f = setup();
    await f.cancel();
    expect(f.log).toEqual([
      'started',
      'delete post',
      'status CANCELLED',
      'finished',
    ]);
    expect(f.deleteManagedPost).toHaveBeenCalledWith('u', 'c', 'post', {
      onlyUnpublished: true,
    });
    expect(f.row).toMatchObject({
      managedPostId: null,
      scheduledManagedAt: null,
      cancellation: null,
    });
    expect(f.prisma.$transaction).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      { isolationLevel: 'Serializable' },
    );
    expect(f.operations.invalidateAvailabilityCache).toHaveBeenCalledWith('w');
  });

  it.each([
    ['paid', { paymentAllocations: [{ id: 'a' }] }, 'Paid placement'],
    ['published', { status: 'PUBLISHED' }, 'Published placement'],
    ['completed', { status: 'COMPLETED' }, 'Published placement'],
    ['already out', { publishedAt: new Date() }, 'Published placement'],
    [
      'being cancelled',
      { cancellation: { owner: 'other', retryAfter: new Date(8e14) } },
      'already being cancelled',
    ],
  ])(
    'leaves the post of a %s placement alone',
    async (_name, stored, message) => {
      const f = setup(stored);
      await expect(f.cancel()).rejects.toThrow(message);
      expect(f.log).toEqual([]);
    },
  );

  it('only unlinks a post that another placement still needs', async () => {
    const f = setup({}, { neededBy: 'other' });
    await f.cancel();
    expect(f.deleteManagedPost).not.toHaveBeenCalled();
    expect(f.row).toMatchObject({ status: 'CANCELLED', managedPostId: null });
  });

  it('keeps the placement ready when its post was not touched', async () => {
    const refusal = new ConflictException('Post is already published');
    const f = setup({}, { deletePost: () => Promise.reject(refusal) });
    await expect(f.cancel()).rejects.toBe(refusal);
    expect(f.log).toEqual(['started', 'delete post', 'released']);
    expect(f.row).toMatchObject({ status: 'SCHEDULED', managedPostId: 'post' });
  });

  it('says when the fate of the post is unknown, and leaves the cancellation to the next attempt', async () => {
    const refusal = new ConflictException('Reconcile');
    const f = setup(
      {},
      { deletePost: () => Promise.reject(refusal), outcome: 'UNKNOWN' },
    );
    await expect(f.cancel()).rejects.toThrow('not confirmed');
    expect(f.settleNativeCancellation).toHaveBeenCalledWith(
      'w',
      'post',
      undefined,
    );
    expect(f.log).toEqual(['started', 'delete post', 'left unfinished']);
    expect(f.row.status).toBe('SCHEDULED');
    // Nobody is behind it, so the next attempt may take it over at once.
    expect(+f.row.cancellation!.retryAfter).toBeLessThanOrEqual(Date.now());
  });

  it('deletes the local post when Telegram had already let the message go', async () => {
    let attempts = 0;
    const f = setup(
      {},
      {
        outcome: 'REMOVED',
        deletePost: () =>
          (attempts += 1) === 1
            ? Promise.reject(new Error('database is away'))
            : Promise.resolve({}),
      },
    );
    await f.cancel();
    expect(attempts).toBe(2);
    expect(f.row.status).toBe('CANCELLED');
  });

  it('says so when it could not lift the mark either', async () => {
    const f = setup(
      {},
      { deletePost: () => Promise.reject(new ConflictException('Busy.')) },
    );
    f.prisma.telegramAdPlacementCancellation.deleteMany.mockRejectedValueOnce(
      new Error('database is away'),
    );
    await expect(f.cancel()).rejects.toThrow(/Busy\. .*takes no payments/);
  });

  it('does not cancel a placement that went out meanwhile', async () => {
    const f = setup();
    f.deleteManagedPost.mockImplementationOnce(() => {
      Object.assign(f.row, { status: 'PUBLISHED', publishedAt: new Date() });
      return Promise.resolve({});
    });
    await expect(f.cancel()).rejects.toThrow('changed while');
    expect(f.row).toMatchObject({ status: 'PUBLISHED', cancellation: null });
  });

  it.each([
    new Prisma.PrismaClientKnownRequestError('serialization failure', {
      code: 'P2034',
      clientVersion: 'test',
    }),
    Object.assign(new Error('TransactionWriteConflict'), {
      name: 'DriverAdapterError',
      cause: { kind: 'TransactionWriteConflict' },
    }),
  ])(
    'answers a payment recorded at the same moment with a conflict, the post untouched',
    async (error) => {
      const f = setup();
      f.prisma.$transaction.mockRejectedValueOnce(error);
      await expect(f.cancel()).rejects.toBeInstanceOf(ConflictException);
      expect(f.log).toEqual([]);
    },
  );

  it('finishes a cancelled placement that kept its post', async () => {
    const f = setup({ status: 'CANCELLED' });
    await f.cancel();
    expect(f.deleteManagedPost).toHaveBeenCalledTimes(1);
    expect(f.row.managedPostId).toBeNull();
  });
});

import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { cancelPlacement } from './telegram-ad-placement-cancellation';

type Row = {
  status: string;
  managedPostId: string | null;
  publishedAt: Date | null;
  paymentAllocations: { id: string }[];
};

/** One stored placement; the log keeps the order of what happened to it and to its post. */
function setup(stored: Partial<Row> = {}, deletePost?: () => Promise<unknown>) {
  const row = {
    id: 'p',
    telegramChannelId: 'c',
    status: 'SCHEDULED',
    managedPostId: 'post',
    publishedAt: null,
    scheduledManagedAt: new Date(),
    paymentAllocations: [],
    updatedAt: new Date(1),
    ...stored,
  };
  const log: string[] = [];
  const write = (data: Partial<typeof row>) => {
    Object.assign(row, data, { updatedAt: new Date(+row.updatedAt + 1) });
    if (data.status) log.push(`status ${data.status}`);
    return Promise.resolve({ ...row });
  };
  const telegramAdSalePlacement = {
    findFirst: jest.fn(() => Promise.resolve({ ...row })),
    update: jest.fn(({ data }: { data: Partial<typeof row> }) => write(data)),
    updateMany: jest.fn(
      (args: {
        where: { status: string; updatedAt: Date };
        data: Partial<typeof row>;
      }) =>
        args.where.status === row.status &&
        +args.where.updatedAt === +row.updatedAt
          ? write(args.data)
          : Promise.resolve(null),
    ),
  };
  const prisma = {
    telegramAdSalePlacement,
    $transaction: jest.fn((run: (tx: unknown) => unknown) =>
      Promise.resolve(run({ telegramAdSalePlacement })),
    ),
  };
  const deleteManagedPost = jest.fn(() => {
    log.push('delete post');
    return deletePost ? deletePost() : Promise.resolve({});
  });
  const operations = {
    prisma,
    workspace: () => Promise.resolve('w'),
    invalidateAvailabilityCache: jest.fn(),
    appendPlacementFinancials: (placement: unknown) => placement,
    mapPlacement: (placement: unknown) => placement,
    telegramManagedPostMoveService: { deleteManagedPost },
  };
  const cancel = () => cancelPlacement(operations as never, 'u', 's', 'p');
  return { row, log, cancel, prisma, deleteManagedPost, operations };
}

describe('cancelPlacement', () => {
  it('gives the placement up first, then deletes only an unpublished post', async () => {
    const f = setup();
    await f.cancel();
    expect(f.log).toEqual(['status CANCELLED', 'delete post']);
    expect(f.deleteManagedPost).toHaveBeenCalledWith('u', 'c', 'post', {
      onlyUnpublished: true,
    });
    expect(f.row).toMatchObject({
      status: 'CANCELLED',
      managedPostId: null,
      scheduledManagedAt: null,
    });
    expect(f.prisma.$transaction).toHaveBeenCalledWith(expect.anything(), {
      isolationLevel: 'Serializable',
    });
    expect(f.operations.invalidateAvailabilityCache).toHaveBeenCalledWith('w');
  });

  it.each([
    ['paid', { paymentAllocations: [{ id: 'a' }] }, 'Paid placement'],
    ['published', { status: 'PUBLISHED' }, 'Published placement'],
    ['completed', { status: 'COMPLETED' }, 'Published placement'],
    ['already out', { publishedAt: new Date() }, 'Published placement'],
  ])(
    'leaves the post of a %s placement alone',
    async (_name, stored, message) => {
      const f = setup(stored);
      await expect(f.cancel()).rejects.toThrow(message);
      expect(f.log).toEqual([]);
    },
  );

  it('gives the placement its state back when the post cannot be deleted', async () => {
    const refusal = new ConflictException('Post is already published');
    const f = setup({}, () => Promise.reject(refusal));
    await expect(f.cancel()).rejects.toBe(refusal);
    expect(f.log).toEqual([
      'status CANCELLED',
      'delete post',
      'status SCHEDULED',
    ]);
    expect(f.row.managedPostId).toBe('post');
  });

  it('does not overwrite a newer change when it gives the state back', async () => {
    const f = setup({}, () => {
      Object.assign(f.row, { status: 'PUBLISHED', updatedAt: new Date(99) });
      return Promise.reject(new ConflictException('busy'));
    });
    await expect(f.cancel()).rejects.toThrow('busy');
    expect(f.row.status).toBe('PUBLISHED');
  });

  it('answers a payment recorded at the same moment with a conflict, the post untouched', async () => {
    const f = setup();
    f.prisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('serialization failure', {
        code: 'P2034',
        clientVersion: 'test',
      }),
    );
    await expect(f.cancel()).rejects.toBeInstanceOf(ConflictException);
    expect(f.log).toEqual([]);
  });

  it('cancels a placement without a post, and finishes one that kept its post', async () => {
    const empty = setup({ managedPostId: null });
    await empty.cancel();
    expect(empty.log).toEqual(['status CANCELLED']);
    const left = setup({ status: 'CANCELLED' });
    await left.cancel();
    expect(left.deleteManagedPost).toHaveBeenCalledTimes(1);
    expect(left.row.managedPostId).toBeNull();
  });
});

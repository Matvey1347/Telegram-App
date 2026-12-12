/* eslint-disable @typescript-eslint/no-unsafe-assignment -- focused Prisma test doubles */
import { Prisma } from '@prisma/client';
import { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';

describe('TelegramManagedPostCommandService group assignment', () => {
  function setup(group: { id: string } | null = { id: 'group-1' }) {
    const tx = {
      postGroup: { findFirst: jest.fn().mockResolvedValue(group) },
      telegramManagedPost: {
        count: jest.fn().mockResolvedValue(3),
        create: jest.fn().mockResolvedValue({ id: 'post-1' }),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const workspace = {
      resolveAssignedMemberId: jest.fn().mockResolvedValue({
        workspaceId: 'workspace-1',
        assignedMemberId: 'member-1',
      }),
    };
    const channels = {
      findOne: jest.fn().mockResolvedValue({ id: 'channel-1' }),
    };
    const presentation = {
      attachManagedPostIcons: jest.fn((posts: unknown[]) =>
        Promise.resolve(posts),
      ),
    };
    const media = {
      persistMediaUrls: jest
        .fn()
        .mockReturnValue({ imageUrls: [], mediaItems: [] }),
    };
    const revisions = {
      createManagedPostRevision: jest.fn().mockResolvedValue(undefined),
    };
    const service = new TelegramManagedPostCommandService(
      prisma as never,
      workspace as never,
      {} as never,
      channels as never,
      presentation as never,
      {} as never,
      {} as never,
      media as never,
      revisions as never,
    );
    return { service, prisma, tx, revisions };
  }

  it('validates and assigns a group in the managed-post transaction', async () => {
    const { service, prisma, tx, revisions } = setup();

    await service.createManagedPost(
      'user-1',
      'channel-1',
      { title: 'Post' },
      { groupId: 'group-1' },
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.postGroup.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'group-1',
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
      },
      select: { id: true },
    });
    expect(tx.telegramManagedPost.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          groupId: 'group-1',
          groupPosition: 3,
        }),
      }),
    );
    expect(revisions.createManagedPostRevision).toHaveBeenCalledWith(
      tx,
      { id: 'post-1' },
      'created',
      'user-1',
    );
  });

  it('rejects a group from another workspace or channel', async () => {
    const { service, tx } = setup(null);

    await expect(
      service.createManagedPost(
        'user-1',
        'channel-1',
        { title: 'Post' },
        { groupId: 'foreign-group' },
      ),
    ).rejects.toThrow('Post group is unavailable');
    expect(tx.telegramManagedPost.create).not.toHaveBeenCalled();
  });
});

describe('TelegramManagedPostCommandService source key', () => {
  type Row = {
    id: string;
    workspaceId: string;
    telegramChannelId: string;
    jsonImportKey: string | null;
  };
  const same = (row: Row, other: Omit<Row, 'id'>) =>
    row.workspaceId === other.workspaceId &&
    row.telegramChannelId === other.telegramChannelId &&
    row.jsonImportKey === other.jsonImportKey;

  /** Posts held in memory behind the unique key of the table; a failed
   * transaction takes its rows back. */
  function setup(rows: Row[] = []) {
    const tx = {
      telegramManagedPost: {
        create: jest.fn(({ data }: { data: Omit<Row, 'id'> }) => {
          if (data.jsonImportKey && rows.some((row) => same(row, data))) {
            throw new Prisma.PrismaClientKnownRequestError('duplicate', {
              code: 'P2002',
              clientVersion: 'test',
            });
          }
          const row = { ...data, id: `post-${rows.length + 1}` };
          rows.push(row);
          return Promise.resolve(row);
        }),
      },
    };
    const prisma = {
      telegramManagedPost: {
        findFirst: jest.fn(({ where }: { where: Omit<Row, 'id'> }) =>
          Promise.resolve(rows.find((row) => same(row, where)) ?? null),
        ),
      },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) => {
          const before = [...rows];
          try {
            return await callback(tx);
          } catch (error) {
            rows.splice(0, rows.length, ...before);
            throw error;
          }
        },
      ),
    };
    const service = new TelegramManagedPostCommandService(
      prisma as never,
      {
        resolveAssignedMemberId: () =>
          Promise.resolve({
            workspaceId: 'workspace-1',
            assignedMemberId: 'member-1',
          }),
      } as never,
      {} as never,
      { findOne: () => Promise.resolve({ id: 'channel-1' }) } as never,
      {
        attachManagedPostIcons: (posts: unknown[]) => Promise.resolve(posts),
      } as never,
      {} as never,
      {} as never,
      {
        persistMediaUrls: () => ({ imageUrls: [], mediaItems: [] }),
      } as never,
      { createManagedPostRevision: () => Promise.resolve() } as never,
    );
    const create = (
      options: Parameters<typeof service.createManagedPost>[3] = {},
      channelId = 'channel-1',
    ) =>
      service.createManagedPost(
        'user-1',
        channelId,
        { title: 'Post' },
        options,
      );
    return { rows, prisma, create };
  }

  it('returns the post made the first time when the key repeats', async () => {
    const { rows, create } = setup();
    const onCreated = jest.fn().mockResolvedValue(undefined);

    const first = await create({ sourceKey: 'job-1:channel-1', onCreated });
    const repeat = await create({ sourceKey: 'job-1:channel-1', onCreated });

    expect(repeat.id).toBe(first.id);
    expect(rows).toHaveLength(1);
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it('leaves no post when the hook fails, and the repeat makes exactly one', async () => {
    const { rows, create } = setup();
    const onCreated = jest
      .fn()
      .mockRejectedValueOnce(new Error('link failed'))
      .mockResolvedValue(undefined);

    await expect(
      create({ sourceKey: 'job-1:channel-1', onCreated }),
    ).rejects.toThrow('link failed');
    expect(rows).toHaveLength(0);

    await create({ sourceKey: 'job-1:channel-1', onCreated });
    expect(rows).toHaveLength(1);
  });

  it('takes the post of a run that created it between lookup and insert', async () => {
    const winner = {
      id: 'winner',
      workspaceId: 'workspace-1',
      telegramChannelId: 'channel-1',
      jsonImportKey: 'source:job-1:channel-1',
    };
    const { rows, prisma, create } = setup([winner]);
    prisma.telegramManagedPost.findFirst.mockResolvedValueOnce(null);

    const post = await create({ sourceKey: 'job-1:channel-1' });

    expect(post.id).toBe('winner');
    expect(rows).toEqual([winner]);
  });

  it('passes on a unique violation that is not about the key', async () => {
    const { rows, create } = setup();
    const foreign = new Prisma.PrismaClientKnownRequestError('other index', {
      code: 'P2002',
      clientVersion: 'test',
    });

    await expect(
      create({
        sourceKey: 'job-1:channel-1',
        onCreated: () => Promise.reject(foreign),
      }),
    ).rejects.toBe(foreign);
    expect(rows).toHaveLength(0);
  });

  it('keeps a key apart between channels and from import keys', async () => {
    const { rows, create } = setup([
      {
        id: 'imported',
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
        jsonImportKey: 'job-1',
      },
    ]);

    const here = await create({ sourceKey: 'job-1' });
    const there = await create({ sourceKey: 'job-1' }, 'channel-2');

    expect(new Set([here.id, there.id, 'imported']).size).toBe(3);
    expect(rows).toHaveLength(3);
  });

  it('neither looks up nor stores a key when none is given', async () => {
    const { rows, prisma, create } = setup();

    await create();
    await create({ sourceKey: '  ' });

    expect(prisma.telegramManagedPost.findFirst).not.toHaveBeenCalled();
    expect(rows.map((row) => row.jsonImportKey)).toEqual([null, null]);
  });
});

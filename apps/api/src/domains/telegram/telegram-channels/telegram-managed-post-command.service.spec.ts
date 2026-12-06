/* eslint-disable @typescript-eslint/no-unsafe-assignment -- focused Prisma test doubles */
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

  it('runs the durable fence before resolving the group or creating the post', async () => {
    const { service, tx, revisions } = setup();
    const beforeCreate = jest.fn().mockResolvedValue(undefined);
    const groupId = jest.fn().mockResolvedValue('group-1');
    const onCreated = jest.fn().mockResolvedValue(undefined);
    await service.createManagedPost(
      'user-1',
      'channel-1',
      { title: 'Post' },
      {
        beforeCreate,
        groupId,
        onCreated,
      },
    );
    expect(beforeCreate).toHaveBeenCalledWith(tx);
    expect(groupId).toHaveBeenCalledWith(tx);
    expect(onCreated).toHaveBeenCalledWith(tx, 'post-1');
    expect(beforeCreate.mock.invocationCallOrder[0]).toBeLessThan(
      groupId.mock.invocationCallOrder[0],
    );
    expect(
      revisions.createManagedPostRevision.mock.invocationCallOrder[0],
    ).toBeLessThan(onCreated.mock.invocationCallOrder[0]);
  });

  it('skips all draft writes when the durable fence rejects a stale command', async () => {
    const { service, tx, revisions } = setup();
    const groupId = jest.fn();
    const onCreated = jest.fn();
    await expect(
      service.createManagedPost(
        'user-1',
        'channel-1',
        { title: 'Post' },
        {
          beforeCreate: () => Promise.reject(new Error('stale command')),
          groupId,
          onCreated,
        },
      ),
    ).rejects.toThrow('stale command');
    expect(groupId).not.toHaveBeenCalled();
    expect(tx.telegramManagedPost.create).not.toHaveBeenCalled();
    expect(revisions.createManagedPostRevision).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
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

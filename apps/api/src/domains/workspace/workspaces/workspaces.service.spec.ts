import { WorkspacesService } from './workspaces.service';

describe('WorkspacesService premium emoji presentation', () => {
  it('deletes unattributed memberships atomically with their workspace', async () => {
    const tx = {
      telegramInviteLinkMember: { deleteMany: jest.fn().mockReturnValue('delete members') },
      workspace: { delete: jest.fn().mockReturnValue('delete workspace') },
    };
    const prisma = {
      workspaceMember: { findFirst: jest.fn().mockResolvedValue({ role: 'owner' }) },
      ...tx,
      $transaction: jest.fn(),
    };
    const service = new WorkspacesService(prisma as never, {} as never);
    await service.remove('user-1', 'workspace-1');
    expect(tx.telegramInviteLinkMember.deleteMany).toHaveBeenCalledWith({ where: { workspaceId: 'workspace-1' } });
    expect(tx.workspace.delete).toHaveBeenCalledWith({ where: { id: 'workspace-1' } });
    expect(prisma.$transaction).toHaveBeenCalledWith(['delete members', 'delete workspace']);
  });
  it('rejects an invalid timezone before changing the workspace', async () => {
    const prisma = {
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ role: 'owner' }),
      },
      workspace: { update: jest.fn() },
    };
    const service = new WorkspacesService(prisma as never, {} as never);

    await expect(
      service.update('user-1', 'workspace-1', { timezone: 'Not/A_Timezone' }),
    ).rejects.toThrow('Unknown timezone');
    expect(prisma.workspace.update).not.toHaveBeenCalled();
  });

  it('reuses an immutable Telegram asset stored by another workspace', async () => {
    const prisma = {
      workspaceMember: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'membership-1',
            workspaceId: 'workspace-1',
            role: 'OWNER',
            workspace: {
              id: 'workspace-1',
              name: 'Business',
              timezone: 'Europe/Warsaw',
              primaryCurrency: 'UAH',
              secondaryCurrency: 'USD',
              avatarIcon: {
                id: 'icon-1',
                type: 'emoji',
                name: 'premium alien',
                emoji: '![👽](tg://emoji?id=5368324170671202286)',
                imageUrl: null,
              },
            },
          },
        ]),
      },
      telegramCustomEmoji: {
        findMany: jest.fn().mockResolvedValue([
          {
            documentId: '5368324170671202286',
            kind: 'ANIMATED',
            assetUrl: 'https://cdn.example.com/alien.tgs',
            renderAssetUrl: 'https://cdn.example.com/alien.json',
            pack: { workspaceId: 'workspace-with-imported-pack' },
          },
        ]),
      },
    };
    const service = new WorkspacesService(prisma as never, {} as never);

    const [workspace] = await service.findAll('user-1');

    expect(workspace.avatarPresentation).toMatchObject({
      type: 'unicode',
      value: '👽',
      telegramCustomEmojiKind: 'ANIMATED',
      telegramCustomEmojiRenderAssetUrl: 'https://cdn.example.com/alien.json',
    });
  });

  it('reports the workspace member count for the client default choice', async () => {
    const prisma = {
      workspaceMember: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'membership-1',
            workspaceId: 'workspace-1',
            role: 'owner',
            workspace: {
              id: 'workspace-1',
              name: 'Business',
              timezone: 'Europe/Warsaw',
              primaryCurrency: 'UAH',
              secondaryCurrency: 'USD',
              avatarIcon: null,
              _count: { members: 3 },
            },
          },
        ]),
      },
      telegramCustomEmoji: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new WorkspacesService(prisma as never, {} as never);

    const [workspace] = await service.findAll('user-1');

    expect(workspace.memberCount).toBe(3);
  });
});

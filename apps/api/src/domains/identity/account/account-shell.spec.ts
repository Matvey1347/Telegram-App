import { AccountService } from './account.service';

describe('AccountService shell read model', () => {
  it('returns only shell identity fields and resolves avatar against active workspace member', async () => {
    const memberAvatar = { id: 'icon-1', type: 'emoji', name: 'Leaf', emoji: '🌿' };
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: 'user-1', email: 'user@example.com', name: 'User', locale: 'ru', appearance: 'v2.dark', profileAvatarIcon: null,
      }) },
    } as any;
    const workspaceService = {
      resolveWorkspaceMembershipForUser: jest.fn().mockResolvedValue({ id: 'member-1', avatarIcon: memberAvatar }),
    } as any;
    const service = new AccountService(prisma, workspaceService, {} as any);

    await expect(service.shell('user-1')).resolves.toMatchObject({
      id: 'user-1', workspaceMemberId: 'member-1', email: 'user@example.com', name: 'User', locale: 'ru', appearance: 'v2.dark',
      avatarPresentation: { type: 'unicode', value: '🌿' },
    });
    expect(prisma.user.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      select: { id: true, email: true, name: true, locale: true, appearance: true, profileAvatarIcon: true },
    });
  });

  it.each([null, 'v9.pink'])('reports no design choice for stored %p, so the client keeps its own', async (appearance) => {
    const prisma = {
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'user-1', locale: 'en', appearance, profileAvatarIcon: null }) },
    } as any;
    const workspaceService = { resolveWorkspaceMembershipForUser: jest.fn().mockResolvedValue({ id: 'member-1' }) } as any;
    const service = new AccountService(prisma, workspaceService, {} as any);

    await expect(service.shell('user-1')).resolves.toMatchObject({ appearance: null });
  });

  it('saves the design choice on the signed-in user only', async () => {
    const prisma = { user: { update: jest.fn().mockResolvedValue({ appearance: 'v2.system' }) } } as any;
    const service = new AccountService(prisma, {} as any, {} as any);

    await expect(service.updateAppearance('user-1', 'v2.system')).resolves.toEqual({ appearance: 'v2.system' });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' }, data: { appearance: 'v2.system' }, select: { appearance: true },
    });
  });
});

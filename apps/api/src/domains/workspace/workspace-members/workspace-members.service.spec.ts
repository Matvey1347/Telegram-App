import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WorkspaceRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { WorkspaceMembersService } from './workspace-members.service';

describe('WorkspaceMembersService create identity', () => {
  const member = {
    id: 'member-1',
    userId: 'new-user',
    user: { id: 'new-user', name: 'New user', email: 'new@example.com' },
    avatarIcon: null,
    assignedTelegramUserAccounts: [],
  };

  const setup = (
    accounts: Array<{ id: string; assignedMemberId: string | null }>,
    roleDefinition: { id: string; systemKey: 'OWNER' | null } | null = {
      id: 'role-content',
      systemKey: null,
    },
  ) => {
    const tx = {
      user: {
        update: jest.fn(),
      },
      workspaceMember: {
        create: jest.fn().mockResolvedValue(member),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          ...member,
          assignedTelegramUserAccounts: [{ id: 'account-1' }],
        }),
      },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue(accounts),
        updateMany: jest.fn().mockResolvedValue({ count: accounts.length }),
      },
      telegramInviteLink: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
      },
    };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          ...member.user,
          profileAvatarIconId: 'global-avatar',
          telegramUsername: 'global_user',
        }),
      },
      workspaceRoleDefinition: {
        findFirst: jest.fn().mockResolvedValue(roleDefinition),
      },
      workspaceMember: {
        count: jest.fn().mockResolvedValue(1),
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramInviteLink: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const workspaceService = {
      requireWorkspaceRole: jest.fn().mockResolvedValue({
        workspaceId: 'workspace-1',
        role: WorkspaceRole.owner,
      }),
    };
    return {
      service: new WorkspaceMembersService(
        prisma as never,
        workspaceService as never,
        {} as never,
      ),
      prisma,
      tx,
    };
  };

  it('assigns one workspace MTProto account in the create transaction', async () => {
    const { service, tx } = setup([
      { id: 'account-1', assignedMemberId: null },
    ]);

    await service.create('owner-user', {
      email: 'new@example.com',
      telegramUserAccountIds: ['account-1'],
    });

    expect(tx.telegramUserAccountIntegration.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-1',
        id: { in: ['account-1'] },
      },
      select: { id: true, assignedMemberId: true },
    });
    expect(tx.telegramUserAccountIntegration.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { assignedMemberId: 'member-1' } }),
    );
    expect(tx.workspaceMember.findUniqueOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'member-1' } }),
    );
  });

  it('sets a supplied password for an existing account with no workspace memberships', async () => {
    const { service, prisma, tx } = setup([]);
    prisma.workspaceMember.count.mockResolvedValue(0);

    await service.create('owner-user', {
      email: 'new@example.com',
      password: 'member-password',
    });

    const passwordHash = tx.user.update.mock.calls[0]?.[0]?.data.passwordHash;
    expect(await bcrypt.compare('member-password', passwordHash)).toBe(true);
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'new-user' },
      data: {
        passwordHash,
        authVersion: { increment: 1 },
      },
    });
  });

  it('returns a generated password for an existing account with no workspace memberships', async () => {
    const { service, prisma, tx } = setup([]);
    prisma.workspaceMember.count.mockResolvedValue(0);

    const result = await service.create('owner-user', {
      email: 'new@example.com',
    });

    expect(result.temporaryPassword).toEqual(expect.any(String));
    expect(result.temporaryPassword).toHaveLength(16);
    const passwordHash = tx.user.update.mock.calls[0]?.[0]?.data.passwordHash;
    expect(await bcrypt.compare(result.temporaryPassword!, passwordHash)).toBe(
      true,
    );
  });

  it('does not let a workspace invitation replace an existing account password', async () => {
    const { service, tx } = setup([]);

    await expect(
      service.create('owner-user', {
        email: 'new@example.com',
        password: 'member-password',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.workspaceMember.create).not.toHaveBeenCalled();
  });

  it('does not rewrite unresolved invite links when their attribution is unchanged', async () => {
    const { service, prisma } = setup([]);
    prisma.telegramInviteLink.findMany.mockResolvedValue([
      {
        id: 'invite-link-1',
        creatorTelegramUserId: null,
        creatorUsername: '@unassigned_creator',
        creatorFirstName: null,
        creatorLastName: null,
        creatorPhotoUrl: null,
        creatorMemberId: null,
        creatorMatchSource: 'UNRESOLVED',
      },
    ]);

    await service.create('owner-user', {
      email: 'new@example.com',
      telegramUsername: '@new_user',
    });

    expect(prisma.telegramInviteLink.updateMany).not.toHaveBeenCalled();
  });

  it('rejects an account outside the active workspace', async () => {
    const { service } = setup([]);

    await expect(
      service.create('owner-user', {
        email: 'new@example.com',
        telegramUserAccountIds: ['outside-account'],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects username and connected-account identities together', async () => {
    const { service, prisma } = setup([]);

    await expect(
      service.create('owner-user', {
        email: 'new@example.com',
        telegramUsername: '@new_user',
        telegramUserAccountIds: ['account-1'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('creates a member with a real workspace role definition', async () => {
    const { service, tx } = setup([]);

    await service.create('owner-user', {
      email: 'new@example.com',
      roleDefinitionId: 'role-content',
    });

    expect(tx.workspaceMember.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: WorkspaceRole.member,
          roleDefinitionId: 'role-content',
          avatarIconId: 'global-avatar',
          telegramUsername: 'global_user',
        }),
      }),
    );
  });

  it('rejects a role definition outside the active workspace', async () => {
    const { service, prisma, tx } = setup([], null);

    await expect(
      service.create('owner-user', {
        email: 'new@example.com',
        roleDefinitionId: 'outside-role',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.workspaceRoleDefinition.findFirst).toHaveBeenCalledWith({
      where: { id: 'outside-role', workspaceId: 'workspace-1' },
      select: { id: true, systemKey: true },
    });
    expect(tx.workspaceMember.create).not.toHaveBeenCalled();
  });

  it('updates a member to a real workspace role definition', async () => {
    const saved = {
      ...member,
      role: WorkspaceRole.member,
      avatarIcon: null,
      roleDefinition: {
        id: 'role-reviewer',
        name: 'Reviewer',
        systemKey: null,
        icon: null,
      },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      workspaceMember: {
        update: jest.fn().mockResolvedValue(saved),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue({ role: WorkspaceRole.member }),
        count: jest.fn().mockResolvedValue(2),
      },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = {
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'member-1',
          workspaceId: 'workspace-1',
          userId: 'new-user',
          role: WorkspaceRole.member,
        }),
      },
      workspaceRoleDefinition: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'role-reviewer', systemKey: null }),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const workspaceService = {
      requireWorkspaceRole: jest.fn().mockResolvedValue({
        workspaceId: 'workspace-1',
        role: WorkspaceRole.owner,
      }),
    };
    const service = new WorkspaceMembersService(
      prisma as never,
      workspaceService as never,
      {} as never,
    );

    const result = await service.update('owner-user', 'member-1', {
      roleDefinitionId: 'role-reviewer',
    });

    expect(tx.workspaceMember.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: WorkspaceRole.member,
          roleDefinitionId: 'role-reviewer',
        }),
      }),
    );
    expect(result.roleDefinition).toEqual(
      expect.objectContaining({ id: 'role-reviewer', name: 'Reviewer' }),
    );
  });

  describe('WorkspaceMembersService remove locking', () => {
    const build = (targetRole: WorkspaceRole) => {
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        workspaceMember: {
          findFirst: jest
            .fn()
            .mockResolvedValueOnce({ role: targetRole })
            .mockResolvedValue({ id: 'm1', role: targetRole }),
          count: jest.fn().mockResolvedValue(2),
          delete: jest.fn().mockResolvedValue({ id: 'm1' }),
          deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      };
      const prisma = {
        $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
      };
      const workspaceService = {
        requireWorkspaceRole: jest
          .fn()
          .mockResolvedValue({ workspaceId: 'w1', role: WorkspaceRole.owner }),
      };
      return {
        tx,
        service: new WorkspaceMembersService(
          prisma as never,
          workspaceService as never,
          {} as never,
        ),
      };
    };

    it('does not lock the workspace when removing an ordinary member', async () => {
      const { service, tx } = build(WorkspaceRole.member);
      await service.remove('u1', 'm1');
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.workspaceMember.deleteMany).toHaveBeenCalled();
    });

    it('locks the workspace before removing an owner', async () => {
      const { service, tx } = build(WorkspaceRole.owner);
      await service.remove('u1', 'm1');
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.workspaceMember.delete).toHaveBeenCalled();
    });
  });
});

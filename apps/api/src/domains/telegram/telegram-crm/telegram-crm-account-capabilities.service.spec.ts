import { TelegramCrmAccountCapabilitiesService } from './telegram-crm-account-capabilities.service';

describe('TelegramCrmAccountCapabilitiesService', () => {
  it('refuses to enable publishing while an invite preview owns the session', async () => {
    const accounts = { updateMany: jest.fn().mockResolvedValue({ count: 0 }) };
    const service = new TelegramCrmAccountCapabilitiesService(
      { telegramUserAccountIntegration: accounts } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        requireOwnOrAny: jest.fn().mockResolvedValue({}),
      } as never,
      {
        find: jest.fn().mockResolvedValue({
          id: 'account-1',
          mtprotoPublishingEnabled: false,
        }),
      } as never,
    );
    await expect(
      service.update('user-1', 'account-1', { mtprotoPublishingEnabled: true }),
    ).rejects.toThrow('preview');
  });
  it('refuses to enable CRM sync while an invite preview owns the session', async () => {
    const accounts = { updateMany: jest.fn().mockResolvedValue({ count: 0 }) };
    const service = new TelegramCrmAccountCapabilitiesService(
      { telegramUserAccountIntegration: accounts } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        requireOwnOrAny: jest.fn().mockResolvedValue({}),
      } as never,
      {
        find: jest
          .fn()
          .mockResolvedValue({ id: 'account-1', crmSyncEnabled: false }),
      } as never,
    );
    await expect(
      service.update('user-1', 'account-1', { crmSyncEnabled: true }),
    ).rejects.toThrow('preview');
  });
  it('refuses account capability changes without MTProto management permission', async () => {
    const update = jest.fn();
    const service = new TelegramCrmAccountCapabilitiesService(
      { telegramUserAccountIntegration: { update } } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        requireOwnOrAny: jest.fn().mockRejectedValue(new Error('forbidden')),
      } as never,
      {
        find: jest
          .fn()
          .mockResolvedValue({ id: 'account-1', assignedMemberId: 'member' }),
      } as never,
    );
    await expect(
      service.update('user-1', 'account-1', { mtprotoPublishingEnabled: true }),
    ).rejects.toThrow('forbidden');
    expect(update).not.toHaveBeenCalled();
  });
  it('updates each account capability independently and leaves omitted flags untouched', async () => {
    const account = {
      id: 'account-1',
      crmSyncEnabled: false,
      crmSendEnabled: false,
      mtprotoPublishingEnabled: true,
      isPreferredInviteLinkAccount: false,
    };
    const prisma = {
      telegramAdCrmWorkspaceSettings: { findFirst: jest.fn() },
      telegramUserAccountIntegration: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          ...account,
          crmSendEnabled: true,
        }),
      },
    };
    const service = new TelegramCrmAccountCapabilitiesService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
        requireOwnOrAny: jest.fn().mockResolvedValue({}),
      } as never,
      { find: jest.fn().mockResolvedValue(account) } as never,
    );

    const result = await service.update('user-1', 'account-1', {
      crmSendEnabled: true,
    });

    expect(
      prisma.telegramUserAccountIntegration.updateMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ data: { crmSendEnabled: true } }),
    );
    expect(result).toEqual({
      accountId: 'account-1',
      crmSyncEnabled: false,
      crmSendEnabled: true,
      mtprotoPublishingEnabled: true,
      isPreferredInviteLinkAccount: false,
    });
  });

  it.each([true, false])(
    'accepts only active connected accounts as default (%s)',
    async (isActive) => {
      const account = {
        id: 'account-new',
        isActive,
        status: 'connected',
        sessionEncrypted: 'fixture',
        sessionIv: 'fixture',
        sessionAuthTag: 'fixture',
        isPreferredInviteLinkAccount: false,
        mtprotoPublishingEnabled: false,
      };
      const accounts = {
        findUnique: jest.fn().mockResolvedValue(account),
        updateMany: jest.fn(),
        update: jest.fn().mockResolvedValue({
          ...account,
          isPreferredInviteLinkAccount: true,
        }),
      };
      const tx = {
        telegramUserAccountIntegration: accounts,
        $executeRaw: jest.fn(),
      };
      const runtime = { wake: jest.fn() };
      const service = new TelegramCrmAccountCapabilitiesService(
        { $transaction: (run: (db: typeof tx) => unknown) => run(tx) } as never,
        {
          require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
          requireOwnOrAny: jest.fn().mockResolvedValue({}),
        } as never,
        { find: jest.fn().mockResolvedValue(account) } as never,
        runtime as never,
      );
      const result = service.update('user-1', account.id, {
        isPreferredInviteLinkAccount: true,
      });
      if (!isActive) {
        await expect(result).rejects.toThrow('Connect and activate');
        expect(accounts.updateMany).not.toHaveBeenCalled();
        return;
      }
      await expect(result).resolves.toMatchObject({
        isPreferredInviteLinkAccount: true,
        mtprotoPublishingEnabled: false,
      });
      expect(accounts.updateMany).toHaveBeenCalledWith({
        where: {
          workspaceId: 'workspace-1',
          id: { not: account.id },
          isPreferredInviteLinkAccount: true,
        },
        data: { isPreferredInviteLinkAccount: false },
      });
      expect(runtime.wake).not.toHaveBeenCalled();
    },
  );
});

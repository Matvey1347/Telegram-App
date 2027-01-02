import { TelegramCrmSettingsService } from './telegram-crm-settings.service';
import { TelegramCrmSyncStateService } from './telegram-crm-sync-state.service';

describe('TelegramCrmSettingsService', () => {
  it('returns virtual safe defaults without creating or updating a row', async () => {
    const prisma = {
      telegramAdCrmWorkspaceSettings: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    const service = new TelegramCrmSettingsService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      } as never,
      {} as never,
    );

    const result = await service.get('user-1');

    expect(result).toMatchObject({
      workspaceId: 'workspace-1',
      defaultCrmSenderAccountId: null,
      createdAt: null,
      updatedAt: null,
    });
    expect(prisma.telegramAdCrmWorkspaceSettings.create).not.toHaveBeenCalled();
    expect(prisma.telegramAdCrmWorkspaceSettings.update).not.toHaveBeenCalled();
  });

  it('validates import tags after taking the deletion lock and rejects a deleted tag', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      telegramAdvertiserTag: { findMany: jest.fn().mockResolvedValue([]) },
      telegramAdCrmWorkspaceSettings: { create: jest.fn(), update: jest.fn() },
    };
    const service = new TelegramCrmSettingsService(
      { $transaction: (run: (db: typeof tx) => unknown) => run(tx) } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      } as never,
      {} as never,
    );
    await expect(
      service.update('user-1', { importTagIds: ['deleted-tag'] }),
    ).rejects.toMatchObject({ status: 400 });
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.telegramAdvertiserTag.findMany.mock.invocationCallOrder[0],
    );
    expect(tx.telegramAdCrmWorkspaceSettings.create).not.toHaveBeenCalled();
    expect(tx.telegramAdCrmWorkspaceSettings.update).not.toHaveBeenCalled();
  });

  it('does not apply an audience purchase tag over a manually selected audience', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      telegramAdvertiserTag: {
        findMany: jest.fn().mockResolvedValue([{ id: 'external' }]),
        findFirst: jest.fn().mockResolvedValue({
          id: 'external',
          audienceKey: 'внеш',
          systemKey: null,
          name: 'внеш',
        }),
      },
      telegramAdCrmWorkspaceSettings: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          workspaceId: 'workspace-1',
          defaultCrmSenderAccountId: null,
          importTagIds: ['external'],
          purchaseTagId: 'external',
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      },
      telegramAdSalePlacement: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { sale: { advertiserId: 'chosen' } },
            { sale: { advertiserId: 'untagged' } },
          ]),
      },
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn().mockResolvedValue([{ advertiserId: 'chosen' }]),
        createMany: jest.fn(),
      },
    };
    const service = new TelegramCrmSettingsService(
      { $transaction: (run: (db: typeof tx) => unknown) => run(tx) } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      } as never,
      {} as never,
    );
    await service.update('user-1', {
      importTagIds: ['external'],
      purchaseTagId: 'external',
    });
    expect(tx.telegramAdvertiserTagAssignment.createMany).toHaveBeenCalledWith({
      data: [
        {
          workspaceId: 'workspace-1',
          advertiserId: 'untagged',
          tagId: 'external',
        },
      ],
      skipDuplicates: true,
    });
  });
});

describe('TelegramCrmSyncStateService', () => {
  it('returns NOT_STARTED for a missing row without materializing sync state', async () => {
    const prisma = {
      telegramCrmAccountSyncState: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };
    const service = new TelegramCrmSyncStateService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      } as never,
      { find: jest.fn().mockResolvedValue({ id: 'account-1' }) } as never,
    );

    const result = await service.get('user-1', 'account-1');

    expect(result.initialImportStatus).toBe('NOT_STARTED');
    expect(result.createdAt).toBeNull();
    expect(prisma.telegramCrmAccountSyncState.create).not.toHaveBeenCalled();
  });
});

import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { reconcileWorkspaceAccountDialogs } from './telegram-user-account-dialog-sync';
import { ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import { TelegramUserAccountStatus } from '@prisma/client';
import { TelegramUserAccountsService } from './telegram-user-accounts.service';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';
import { REVOKED_TELEGRAM_SESSION_MESSAGE } from '@api/telegram/shared/mtproto/telegram-session-errors';

describe('TelegramUserAccountsService account checks', () => {
  it('confirms QR 2FA from a valid temporary session without a phone-code hash', async () => {
    const account = {
      id: 'account-qr-2fa',
      workspaceId: 'workspace-1',
      label: '@owner',
      status: TelegramUserAccountStatus.needs_password,
      updatedAt: new Date(),
      apiId: '123',
      apiHashEncrypted: 'hash',
      apiHashIv: 'hash-iv',
      apiHashAuthTag: 'hash-tag',
      loginPhoneCodeHash: null,
      loginTempSessionEncrypted: 'temp',
      loginTempSessionIv: 'temp-iv',
      loginTempSessionAuthTag: 'temp-tag',
    };
    const prisma = {
      telegramUserAccountIntegration: {
        findFirst: jest.fn().mockResolvedValue(account),
      },
    };
    const profile = {
      id: '42',
      username: 'owner',
      firstName: 'Owner',
      lastName: null,
      photoUrl: null,
      nameColor: null,
      capabilities: {
        isPremium: false,
        captionLengthMax: 1024,
        messageLengthMax: 4096,
        maxUploadFileSizeMb: 2000,
        supportsCustomEmoji: false,
        checkedAt: new Date().toISOString(),
        limitsSource: 'telegram_config',
      },
    };
    const signInWithPassword = jest.fn().mockResolvedValue({
      session: 'authorized-session',
      me: profile,
    });
    const service = new TelegramUserAccountsService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { decrypt: jest.fn().mockReturnValue('decrypted') } as never,
      { signInWithPassword } as never,
      {} as never,
      { get: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { writeStructured: jest.fn() } as never,
    );
    const connected = {
      ...account,
      status: TelegramUserAccountStatus.connected,
    };
    (
      service as unknown as { loginFinalizer: { finalize: jest.Mock } }
    ).loginFinalizer = {
      finalize: jest.fn().mockResolvedValue(connected),
    };
    jest
      .spyOn(service as never, 'syncDialogsAfterConnect' as never)
      .mockResolvedValue({ success: true } as never);

    await expect(
      service.confirmPassword('user-1', account.id, { password: 'secret' }),
    ).resolves.toEqual(
      expect.objectContaining({
        status: TelegramUserAccountStatus.connected,
      }),
    );
    expect(signInWithPassword).toHaveBeenCalledWith({
      apiId: '123',
      apiHash: 'decrypted',
      password: 'secret',
      tempSession: 'decrypted',
    });
  });

  it('returns the code delivery channel selected by Telegram', async () => {
    const account = {
      id: 'account-1',
      workspaceId: 'workspace-1',
      apiId: '123',
      apiHashEncrypted: 'hash',
      apiHashIv: 'hash-iv',
      apiHashAuthTag: 'hash-tag',
      phoneEncrypted: 'phone',
      phoneIv: 'phone-iv',
      phoneAuthTag: 'phone-tag',
      updatedAt: new Date('2026-08-23T10:00:00.000Z'),
    };
    const prisma = {
      telegramUserAccountIntegration: {
        findFirst: jest.fn().mockResolvedValue(account),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const startLogin = jest.fn().mockResolvedValue({
      phoneCodeHash: 'code-hash',
      isCodeViaApp: true,
      tempSession: 'session',
    });
    const service = new TelegramUserAccountsService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {
        decrypt: jest.fn().mockReturnValue('decrypted'),
        encrypt: jest.fn().mockReturnValue({
          encrypted: 'temp-session',
          iv: 'temp-iv',
          authTag: 'temp-tag',
        }),
      } as never,
      {
        startLogin,
      } as never,
      {} as never,
      { get: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { writeStructured: jest.fn() } as never,
    );

    await expect(
      service.startLogin('user-1', account.id, { delivery: 'SMS' }),
    ).resolves.toEqual({
      success: true,
      status: TelegramUserAccountStatus.needs_code,
      isCodeViaApp: true,
    });
    expect(startLogin).toHaveBeenCalledWith(
      account.apiId,
      'decrypted',
      'decrypted',
      true,
    );
  });

  it('keeps a usable app-code state when Telegram refuses SMS delivery', async () => {
    const account = {
      id: 'account-1',
      workspaceId: 'workspace-1',
      apiId: '123',
      apiHashEncrypted: 'hash',
      apiHashIv: 'hash-iv',
      apiHashAuthTag: 'hash-tag',
      phoneEncrypted: 'phone',
      phoneIv: 'phone-iv',
      phoneAuthTag: 'phone-tag',
      updatedAt: new Date('2026-08-23T10:00:00.000Z'),
    };
    const prisma = {
      telegramUserAccountIntegration: {
        findFirst: jest.fn().mockResolvedValue(account),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const rpcError = Object.assign(
      new Error('406: SEND_CODE_UNAVAILABLE (caused by auth.ResendCode)'),
      { errorMessage: 'SEND_CODE_UNAVAILABLE' },
    );
    const startLogin = jest
      .fn()
      .mockRejectedValueOnce(rpcError)
      .mockResolvedValueOnce({
        phoneCodeHash: 'fallback-code-hash',
        isCodeViaApp: true,
        tempSession: 'fallback-session',
      });
    const service = new TelegramUserAccountsService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {
        decrypt: jest.fn().mockReturnValue('decrypted'),
        encrypt: jest.fn().mockReturnValue({
          encrypted: 'temp-session',
          iv: 'temp-iv',
          authTag: 'temp-tag',
        }),
      } as never,
      { startLogin } as never,
      {} as never,
      { get: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { writeStructured: jest.fn() } as never,
    );

    await expect(
      service.startLogin('user-1', account.id, { delivery: 'SMS' }),
    ).resolves.toEqual({
      success: true,
      status: TelegramUserAccountStatus.needs_code,
      isCodeViaApp: true,
      smsUnavailable: true,
    });
    expect(startLogin).toHaveBeenNthCalledWith(
      2,
      account.apiId,
      'decrypted',
      'decrypted',
    );
    expect(
      prisma.telegramUserAccountIntegration.updateMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: account.workspaceId,
          updatedAt: account.updatedAt,
        }),
        data: expect.objectContaining({
          loginPhoneCodeHash: 'fallback-code-hash',
        }),
      }),
    );
  });

  it('does not let a delayed phone login overwrite newer account state', async () => {
    const account = {
      id: 'account-1',
      workspaceId: 'workspace-1',
      apiId: '123',
      apiHashEncrypted: 'hash',
      apiHashIv: 'hash-iv',
      apiHashAuthTag: 'hash-tag',
      phoneEncrypted: 'phone',
      phoneIv: 'phone-iv',
      phoneAuthTag: 'phone-tag',
      updatedAt: new Date('2026-08-23T10:00:00.000Z'),
    };
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const service = new TelegramUserAccountsService(
      {
        telegramUserAccountIntegration: {
          findFirst: jest.fn().mockResolvedValue(account),
          updateMany,
        },
      } as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {
        decrypt: jest.fn().mockReturnValue('decrypted'),
        encrypt: jest.fn().mockReturnValue({
          encrypted: 'temp-session',
          iv: 'temp-iv',
          authTag: 'temp-tag',
        }),
      } as never,
      {
        startLogin: jest.fn().mockResolvedValue({
          phoneCodeHash: 'code-hash',
          isCodeViaApp: true,
          tempSession: 'session',
        }),
      } as never,
      {} as never,
      { get: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { writeStructured: jest.fn() } as never,
    );

    await expect(
      service.startLogin('user-1', account.id, { delivery: 'APP' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: account.id,
          workspaceId: account.workspaceId,
          updatedAt: account.updatedAt,
        },
      }),
    );
  });

  it('returns a retryable client error when Telegram rate-limits login codes', async () => {
    const account = {
      id: 'account-1',
      workspaceId: 'workspace-1',
      apiId: '123',
      apiHashEncrypted: 'hash',
      apiHashIv: 'hash-iv',
      apiHashAuthTag: 'hash-tag',
      phoneEncrypted: 'phone',
      phoneIv: 'phone-iv',
      phoneAuthTag: 'phone-tag',
    };
    const update = jest.fn();
    const prisma = {
      telegramUserAccountIntegration: {
        findFirst: jest.fn().mockResolvedValue(account),
        update,
      },
    };
    const startLogin = jest
      .fn()
      .mockRejectedValue(
        Object.assign(
          new Error(
            'A wait of 117 seconds is required (caused by auth.SendCode)',
          ),
          { seconds: 117 },
        ),
      );
    const service = new TelegramUserAccountsService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { decrypt: jest.fn().mockReturnValue('decrypted') } as never,
      { startLogin } as never,
      {} as never,
      { get: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { writeStructured: jest.fn() } as never,
    );

    try {
      await service.startLogin('user-1', account.id, { delivery: 'APP' });
      throw new Error('Expected a rate-limit exception');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const exception = error as HttpException;
      expect(exception.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(exception.getResponse()).toEqual({
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: 'Too Many Requests',
        message: 'Telegram rate limit reached. Try again in 117 seconds.',
        code: 'TELEGRAM_FLOOD_WAIT',
        details: { retryAfterSeconds: 117 },
      });
    }

    expect(update).not.toHaveBeenCalled();
  });

  it('marks a revoked Telegram session as error instead of leaving it connected', async () => {
    const account = {
      id: 'account-1',
      workspaceId: 'workspace-1',
      label: '@owner',
      status: TelegramUserAccountStatus.connected,
      isPremium: false,
      premiumCheckedAt: null,
      captionLengthMax: 1024,
      messageLengthMax: 4096,
      sessionEncrypted: 'session',
      sessionIv: 'session-iv',
      sessionAuthTag: 'session-tag',
      apiId: '123',
      apiHashEncrypted: 'hash',
      apiHashIv: 'hash-iv',
      apiHashAuthTag: 'hash-tag',
    };
    const revoked = {
      ...account,
      status: TelegramUserAccountStatus.error,
      lastErrorMessage: REVOKED_TELEGRAM_SESSION_MESSAGE,
    };
    const update = jest.fn((input: unknown) => {
      void input;
      return Promise.resolve(revoked);
    });
    const prisma = {
      telegramUserAccountIntegration: {
        findFirst: jest.fn().mockResolvedValue(account),
        findFirstOrThrow: jest.fn(),
        update,
      },
    };
    const service = new TelegramUserAccountsService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { decrypt: jest.fn().mockReturnValue('decrypted') } as never,
      {
        getAccountProfile: jest
          .fn()
          .mockRejectedValue(new Error('401: SESSION_REVOKED')),
      } as never,
      {} as never,
      { get: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { writeStructured: jest.fn() } as never,
    );

    await service.check('user-1', account.id);

    expect(update).toHaveBeenCalledTimes(1);
    const updateInput = update.mock.calls[0]?.[0] as {
      where: { id: string };
      data: {
        status: TelegramUserAccountStatus;
        lastErrorMessage: string;
        lastCheckedAt: Date;
      };
    };
    expect(updateInput.where).toEqual({ id: account.id });
    expect(updateInput.data.status).toBe(TelegramUserAccountStatus.error);
    expect(updateInput.data.lastErrorMessage).toBe(
      REVOKED_TELEGRAM_SESSION_MESSAGE,
    );
    expect(updateInput.data.lastCheckedAt).toBeInstanceOf(Date);
  });

  it('forwards real channel sync stages through the import progress stream', async () => {
    const progress: Array<{
      phase: string;
      message: string;
      current: number;
      total: number;
      stageCurrent?: number;
      stageTotal?: number;
    }> = [];
    const syncNow = jest.fn(
      async (
        _userId: string,
        _channelId: string,
        _dto: unknown,
        onProgress: (
          item: {
            phase: string;
            message: string;
            stageCurrent?: number;
            stageTotal?: number;
          },
          current: number,
          total: number,
        ) => Promise<void>,
      ) => {
        await onProgress(
          { phase: 'sync_step', message: 'Importing historical posts' },
          1,
          4,
        );
        await onProgress(
          {
            phase: 'loading_invite_links',
            message: 'Loading invite links 2/5',
            stageCurrent: 2,
            stageTotal: 5,
          },
          2,
          4,
        );
        return { steps: [] };
      },
    );
    const prisma = {
      telegramUserAccountIntegration: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'account-1',
          workspaceId: 'workspace-1',
          label: '@owner',
          apiId: '123',
          apiHashEncrypted: 'hash',
          apiHashIv: 'hash-iv',
          apiHashAuthTag: 'hash-tag',
          sessionEncrypted: 'session',
          sessionIv: 'session-iv',
          sessionAuthTag: 'session-tag',
          isActive: true,
        }),
      },
      telegramChannel: {
        create: jest.fn().mockResolvedValue({
          id: 'workspace-channel-1',
          title: 'Imported channel',
          username: 'imported_channel',
        }),
      },
      telegramChannelAdminLink: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const sourceAccess = {
      normalizeMtprotoPermissions: jest.fn().mockReturnValue({
        role: 'OWNER',
        permissions: {},
      }),
      canBeUsedForAnalytics: jest.fn().mockReturnValue(true),
      upsertAccess: jest.fn().mockResolvedValue({}),
      recordDataSource: jest.fn().mockResolvedValue({}),
    };
    const service = new TelegramUserAccountsService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { decrypt: jest.fn().mockReturnValue('decrypted') } as never,
      {
        getAdminChannels: jest.fn().mockResolvedValue([
          {
            id: '-1001',
            title: 'Imported channel',
            username: 'imported_channel',
            isCreator: true,
            adminRights: null,
          },
        ]),
      } as never,
      sourceAccess as never,
      { get: jest.fn() } as never,
      {
        ensureStorageAvailable: jest.fn().mockResolvedValue(undefined),
        resolveChannelImportPolicy: jest.fn().mockResolvedValue({
          acquisitionType: 'CREATED',
          postsSyncFrom: null,
          inviteLinksSyncFrom: null,
          purchaseTransactionId: null,
        }),
      } as never,
      { syncNow } as never,
      {} as never,
      {} as never,
      { writeStructured: jest.fn() } as never,
    );

    await service.importChannels(
      'user-1',
      'account-1',
      { channels: [{ telegramChannelId: '-1001' }] },
      (item, current, total) => {
        progress.push({ ...item, current, total });
      },
    );

    expect(progress).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          phase: 'sync_step',
          message: 'Imported channel: Importing historical posts',
          current: 33,
          total: 100,
        }),
        expect.objectContaining({
          phase: 'loading_invite_links',
          message: 'Imported channel: Loading invite links 2/5',
          stageCurrent: 2,
          stageTotal: 5,
          current: 55,
          total: 100,
        }),
      ]),
    );
  });
});

describe('OT-06 — dialog refresh for a former owner', () => {
  it.each([true, false])('only invalidates missing role and admin link on a complete scan (%p)', async (complete) => {
    const account = {
      id: 'former-owner',
      workspaceId: 'workspace',
      apiId: '1',
      sessionEncrypted: 'synthetic',
      sessionIv: 'synthetic',
      sessionAuthTag: 'synthetic',
    };
    const adminLinks = new Set(['channel']);
    const sourceRows = new Map([['channel', { role: 'OWNER', canManageInviteLinks: true }]]);
    const prisma = {
      telegramUserAccountIntegration: {
        findFirst: jest.fn().mockResolvedValue(account),
        update: jest.fn(),
      },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([{ id: 'channel', telegramChatId: '524' }]),
      },
      telegramChannelAdminLink: {
        deleteMany: jest.fn(async () => adminLinks.clear()),
      },
      telegramChannelSourceAccess: {
        deleteMany: jest.fn(async () => sourceRows.clear()),
        updateMany: jest.fn(async () => sourceRows.set('channel', { role: 'UNKNOWN', canManageInviteLinks: false })),
      },
      $transaction: jest.fn(async (callback) => callback(prisma)),
    };
    const service = new TelegramUserAccountsService(
      prisma as never,
      { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace') } as never,
      { decrypt: jest.fn().mockReturnValue('synthetic') } as never,
      {
        getAdminChannelsWithProfile: jest.fn().mockResolvedValue({
          channels: [],
          complete,
          profile: { id: 'former-user', capabilities: {} },
        }),
      } as never,
      {} as never, {} as never,
      { upsertAccess: jest.fn() } as never,
      {} as never, {} as never, {} as never, {} as never,
    );

      const emit = jest.spyOn(scheduledTaskWakeNotifier, 'emit');
    await expect(service.syncDialogs('user', account.id)).resolves.toMatchObject({ matchedChannels: 0 });
      // Changed admin links and access re-evaluate automatic sync arming.
      expect(emit).toHaveBeenCalledWith(
        'changed',
        'workspace-auto-sync:workspace',
      );
      emit.mockRestore();
    expect(adminLinks.size).toBe(complete ? 0 : 1);
    expect(sourceRows.has('channel')).toBe(!complete);
  });
});

describe('workspace ownership reconciliation', () => {
  it('links a newly observed owner and removes stale creator privileges after an incomplete former-owner scan', async () => {
    const account = {
      workspaceId: 'workspace',
      apiId: '1',
      sessionEncrypted: 'fixture',
      sessionIv: 'fixture',
      sessionAuthTag: 'fixture',
    };
    const permissions = { canPostMessages: true, canManageInviteLinks: true };
    const former = { id: 'former', role: 'OWNER', ...permissions };
    const current = { id: 'successor', role: 'UNKNOWN' };
    const prisma = {
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([{ id: current.id }]),
        findFirst: jest.fn(async ({ where }) => ({ ...account, id: where.id, apiId: where.id === former.id ? '1' : '2' })),
        update: jest.fn(),
      },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([{ id: 'managed-channel', telegramChatId: '524' }]),
      },
      telegramChannelAdminLink: { deleteMany: jest.fn(), createMany: jest.fn() },
      telegramChannelSourceAccess: {
        deleteMany: jest.fn(),
        updateMany: jest.fn(async ({ where, data }) => {
          if (where.sourceId.not !== former.id) Object.assign(former, data);
        }),
      },
      $transaction: jest.fn(async (run) => run(prisma)),
    };
    const upsertAccess = jest.fn(async (input) => Object.assign(current, { role: input.role }));
    const getAdminChannelsWithProfile = jest.fn(async ({ apiId }, _options: { includeChannelPhotos?: boolean }) => ({
      complete: false,
      profile: { id: apiId, capabilities: {} },
      channels: apiId === '1' ? [] : [{ id: '-100524', title: 'Managed', isCreator: true }],
    }));

    const result = await reconcileWorkspaceAccountDialogs({
      prisma,
      encryptionService: { decrypt: jest.fn().mockReturnValue('fixture') },
      mtprotoClient: { getAdminChannelsWithProfile },
      sourceAccessService: {
        upsertAccess,
        normalizeMtprotoPermissions: jest.fn().mockReturnValue({ role: 'OWNER', permissions }),
        canBeUsedForAnalytics: jest.fn().mockReturnValue(true),
      },
    } as never, 'workspace', former.id);

    expect(result.message).toContain('1/1 other accounts');
    expect(current.role).toBe('OWNER');
    expect(former).toMatchObject({ role: 'UNKNOWN', canPostMessages: false, canManageInviteLinks: false });
    expect(prisma.telegramChannelAdminLink.createMany.mock.calls[0][0].data).toEqual([
      { workspaceId: 'workspace', telegramChannelId: 'managed-channel', telegramUserAccountIntegrationId: current.id, source: 'mtproto' },
    ]);
    expect(prisma.telegramChannelSourceAccess.deleteMany).not.toHaveBeenCalled();
    expect(getAdminChannelsWithProfile.mock.calls[1]?.[1]).toEqual({ includeChannelPhotos: false, includeProfile: false });
  });
});

it.each([false, true])('refreshes registered roles once on channel entry, keeping cached data on failure (%p)', async (failed) => {
  const account = { id: 'a', status: 'connected', isActive: true, sessionEncrypted: 'x', sessionIv: 'x', sessionAuthTag: 'x' };
  const prisma = {
    telegramUserAccountIntegration: { findFirst: jest.fn().mockResolvedValue(account) },
    telegramChannel: { findMany: jest.fn().mockResolvedValue([
      { id: 'one', telegramChatId: '524' }, { id: 'two', telegramChatId: '525' },
    ]) },
    telegramChannelAdminLink: { createMany: jest.fn(), deleteMany: jest.fn() },
    telegramChannelSourceAccess: { updateMany: jest.fn(), deleteMany: jest.fn() },
    $transaction: jest.fn(async (run) => run(prisma)),
  };
  const scan = failed ? jest.fn().mockRejectedValue(new Error('FLOOD_WAIT_30')) : jest.fn().mockResolvedValue({
    complete: true, channels: [
      { id: '-100524', isCreator: true }, { id: '-100525', adminRights: { deleteMessages: true } },
      { id: '-100526', isCreator: true },
    ],
  });
  const catalog = new TelegramSourceAccessService(prisma as never);
  const write = jest.spyOn(catalog, 'upsertAccess').mockResolvedValue({} as never);
  jest.spyOn(catalog, 'channelsForSource').mockResolvedValue([{ channelId: 'one' }] as never);
  const service = new TelegramUserAccountsService(prisma as never,
    { resolveWorkspaceIdForUser: async () => 'w' } as never, { decrypt: () => 'fixture' } as never,
    { getAdminChannelsWithProfile: scan } as never, catalog, {} as never, {} as never, {} as never, {} as never, {} as never);
  const read = () => service.channels('u', 'a');
  await Promise.all([read(), read()]);
  await expect(read()).resolves.toEqual([{ channelId: 'one' }]);
  expect(scan).toHaveBeenCalledTimes(1);
  if (failed) return expect(prisma.$transaction).not.toHaveBeenCalled();
  expect(write.mock.calls.map(([row]) => row)).toMatchObject([
    { channelId: 'one', role: 'OWNER' },
    { channelId: 'two', role: 'ADMIN', permissions: { canDeleteMessages: true, canPostMessages: false, canManageInviteLinks: false, canViewStats: false } },
  ]);
  expect(prisma.telegramChannelSourceAccess.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ rawPermissions: { noAdminAccess: true }, canPostMessages: false }),
  }));
});

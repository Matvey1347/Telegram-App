import {
  TelegramUserAccountChannelsJob,
  type AccountChannelsPayload,
} from './telegram-user-account-channels-job';
import { TelegramUserAccountsService } from './telegram-user-accounts.service';
const containing = (value: Record<string, unknown>): unknown =>
  expect.objectContaining(value);
const policy = {
  acquisitionType: 'PURCHASED' as const,
  postsSyncFrom: new Date('2026-01-01'),
  inviteLinksSyncFrom: new Date('2026-02-01'),
  purchaseTransactionId: 'purchase-transaction',
};
function setup(
  existing: {
    id: string;
    username: string | null;
    telegramChatId: string | null;
  } | null,
  isCreator = true,
) {
  const saved = existing ? { ...existing, ...policy } : null;
  const channel = {
    id: 'existing-channel',
    title: 'Current channel',
    username: 'current_name',
  };
  const prisma = {
    telegramUserAccountIntegration: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'account',
        workspaceId: 'workspace',
        label: 'Owner',
        apiId: '123',
        apiHashEncrypted: 'encrypted',
        apiHashIv: 'iv',
        apiHashAuthTag: 'tag',
        sessionEncrypted: 'encrypted',
        sessionIv: 'iv',
        sessionAuthTag: 'tag',
        isActive: true,
      }),
    },
    telegramChannel: {
      update: jest.fn().mockResolvedValue(channel),
      create: jest.fn().mockResolvedValue(channel),
    },
    telegramChannelAdminLink: { upsert: jest.fn().mockResolvedValue({}) },
    $queryRaw: jest.fn().mockResolvedValue(saved ? [saved] : []),
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  const importPolicy = {
    ensureStorageAvailable: jest.fn().mockResolvedValue(undefined),
    resolveChannelImportPolicy: jest.fn().mockResolvedValue(policy),
  };
  const sourceAccess = {
    normalizeMtprotoPermissions: jest
      .fn()
      .mockReturnValue({ role: isCreator ? 'OWNER' : 'ADMIN', permissions: {} }),
    canBeUsedForAnalytics: jest.fn().mockReturnValue(true),
    upsertAccess: jest.fn().mockResolvedValue({}),
    recordDataSource: jest.fn().mockResolvedValue({}),
  };
  const syncNow = jest.fn().mockResolvedValue({ steps: [] });
  const avatarEmojis = { enqueueInitial: jest.fn().mockResolvedValue(undefined) };
  const getAdminChannels = jest.fn();
  const service = new TelegramUserAccountsService(
    prisma as never,
    {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace'),
    } as never,
    { decrypt: jest.fn().mockReturnValue('decrypted') } as never,
    {
      getAdminChannels: getAdminChannels.mockResolvedValue([
        {
          id: '-100123',
          title: 'Current channel',
          username: 'current_name',
          isCreator,
          adminRights: null,
        },
      ]),
    } as never,
    sourceAccess as never,
    { get: jest.fn() } as never,
    importPolicy as never,
    { syncNow } as never,
    {} as never,
    {} as never,
    { writeStructured: jest.fn() } as never,
    undefined, undefined, undefined, avatarEmojis as never,
  );
  return { service, getAdminChannels, prisma, importPolicy, saved, syncNow, avatarEmojis, sourceAccess };
}
describe('typed Telegram channel import read model', () => {
  it.each([
    { id: 'existing-channel', username: '@CURRENT_NAME', telegramChatId: null },
    {
      id: 'existing-channel',
      username: 'previous_name',
      telegramChatId: '123',
    },
  ])(
    'reuses the matched channel and preserves acquisition/cutoff policy %#',
    async (existing) => {
      const f = setup(existing);
      const result = await f.service.importChannels('user', 'account', {
        channels: [{ telegramChannelId: '-100123' }],
      });
      expect(result.success).toBe(true);
      expect(f.prisma.telegramChannel.create).not.toHaveBeenCalled();
      expect(f.prisma.telegramChannel.update).toHaveBeenCalledWith(
        containing({ where: { id: 'existing-channel' } }),
      );
      expect(f.importPolicy.resolveChannelImportPolicy).toHaveBeenCalledWith(
        containing({
          workspaceId: 'workspace',
          channelId: 'existing-channel',
          existing: f.saved,
        }),
      );
      expect(f.syncNow).toHaveBeenCalledWith(
        'user',
        'existing-channel',
        {},
        expect.any(Function),
      );
    },
  );
  it('aborts before channel writes when storage compatibility is unavailable', async () => {
    const f = setup(null);
    f.importPolicy.ensureStorageAvailable.mockRejectedValue(
      new Error('Storage incompatible'),
    );
    await expect(
      f.service.importChannels('user', 'account', {
        channels: [{ telegramChannelId: '-100123' }],
      }),
    ).rejects.toThrow('Storage incompatible');
    expect(f.prisma.$queryRaw).not.toHaveBeenCalled();
    expect(f.prisma.telegramChannel.create).not.toHaveBeenCalled();
    expect(f.syncNow).not.toHaveBeenCalled();
  });
  it.each([true, false])('admits avatar creation only after owner access is persisted (creator=%s)', async (isCreator) => {
    const f = setup(null, isCreator);
    await f.service.importChannels('user', 'account', { channels: [{ telegramChannelId: '-100123' }] });
    if (isCreator) {
      expect(f.avatarEmojis.enqueueInitial).toHaveBeenCalledWith('workspace', 'existing-channel');
      expect(f.sourceAccess.upsertAccess.mock.invocationCallOrder[0]).toBeLessThan(f.avatarEmojis.enqueueInitial.mock.invocationCallOrder[0]);
    } else expect(f.avatarEmojis.enqueueInitial).not.toHaveBeenCalled();
  });

  it('creates a channel together with the dates its history is read from', async () => {
    const f = setup(null);
    await f.service.importChannels('user', 'account', {
      channels: [{ telegramChannelId: '-100123' }],
    });
    expect(f.prisma.telegramChannel.create).toHaveBeenCalledWith({
      data: containing(policy),
    });
  });
});

/** The job over the real import: what a read answers must reach its outcome. */
describe('channels.import_account over the real import', () => {
  function run(f: ReturnType<typeof setup>, ids = ['-100123']) {
    const kept: AccountChannelsPayload[] = [];
    const access = { memberId: 'm1', isOwner: true, permissionKeys: [] };
    const job = new TelegramUserAccountChannelsJob(
      {} as never,
      {
        registerRequestByContextId: jest.fn(),
        resolve: () =>
          Promise.resolve({ context: () => Promise.resolve(access) }),
      } as never,
      {} as never,
    );
    const result = job.run(
      {
        job: {
          id: 'job-1',
          workspaceId: 'workspace',
          actorUserId: 'user',
          subjectId: 'account',
          payload: {
            channels: ids.map((telegramChannelId) => ({
              item: { telegramChannelId },
              title: 'Current channel',
            })),
          },
        } as never,
        checkpoint: () => Promise.resolve(),
        progress: () => Promise.resolve(),
        keep: (payload) => kept.push(payload as AccountChannelsPayload),
      },
      f.service,
    );
    return { result, kept };
  }

  it('does not call a channel done when its history was not read', async () => {
    const f = setup(null);
    f.syncNow.mockResolvedValue({
      status: 'failed',
      steps: [
        { step: 'historical_posts', status: 'failed', message: 'FLOOD_WAIT' },
      ],
    });
    const { result, kept } = run(f);
    await expect(result).resolves.toMatchObject({
      status: 'FAILED',
      failures: [
        {
          stepKey: '-100123',
          error: { code: 'TELEGRAM_CHANNEL_SYNC_FAILED' },
          retryable: true,
        },
      ],
    });
    expect(kept).toEqual([]);
  });

  it('takes limited visibility of a section for an answer', async () => {
    const f = setup(null);
    f.syncNow.mockResolvedValue({
      status: 'partial',
      steps: [{ step: 'historical_posts', status: 'partial' }],
    });
    await expect(run(f).result).resolves.toEqual({ status: 'SUCCEEDED' });
  });

  it('reads the dialogs of the account once for all channels', async () => {
    const f = setup(null);
    const channel = { title: 'C', username: null, isCreator: true };
    f.getAdminChannels.mockResolvedValue([
      { ...channel, id: '-1' },
      { ...channel, id: '-2' },
    ]);
    await expect(run(f, ['-1', '-2']).result).resolves.toEqual({
      status: 'SUCCEEDED',
    });
    expect(f.syncNow).toHaveBeenCalledTimes(2);
    expect(f.getAdminChannels).toHaveBeenCalledTimes(1);
  });
});

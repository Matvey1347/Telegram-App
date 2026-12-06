import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  createTelegramChannelsTestHarness,
  type TelegramChannelsTestHarness,
} from './__fixtures__/telegram-channels.test-harness';
import {
  buildResolvedTelegramEntity,
  buildTelegramChannel,
  buildTelegramUserAccount,
  resetTelegramTestBuilders,
} from '../../../test-support/telegram-test-builders';
import type { TelegramChannelImportService } from './telegram-channel-import.service';
import { PrivateInvitePreDispatchSessionRevoked } from '@api/telegram/shared/mtproto/telegram-mtproto-exact-invite';

describe('TelegramChannelsService importChannel', () => {
  const prisma = {
    $transaction: jest.fn(),
    $queryRaw: jest.fn().mockResolvedValue([{ available: true }]),
  };
  const workspaceService = {
    resolveWorkspaceIdForUser: jest.fn(),
  };
  const responseCache = {
    clearByPrefix: jest.fn(),
  };
  const encryptionService = {
    decrypt: jest.fn(),
  };
  const mtprotoClient = {
    getPublicChannelInfo: jest.fn(),
    importPrivateChannelInvite: jest.fn(),
    findAccessibleChannelInfoByTitle: jest.fn(),
  };
  const sourceAccessService = {
    recordDataSource: jest.fn(),
    normalizeMtprotoPermissions: jest.fn(() => ({
      role: 'ADMIN',
      permissions: {},
    })),
    upsertAccess: jest.fn(),
  };
  const analyticsService = {};

  let service: TelegramChannelsTestHarness;
  let publicImporter: Pick<TelegramChannelImportService, 'importPublicChannel'>;

  beforeEach(() => {
    jest.clearAllMocks();
    resetTelegramTestBuilders();
    prisma.$transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) =>
        callback({
          $executeRaw: jest.fn().mockResolvedValue(0),
          telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
        }),
    );
    service = createTelegramChannelsTestHarness(
      prisma as never,
      workspaceService as never,
      responseCache as never,
      encryptionService as never,
      mtprotoClient as never,
      sourceAccessService as never,
      analyticsService as never,
    );
    publicImporter = service as TelegramChannelsTestHarness &
      typeof publicImporter;
    workspaceService.resolveWorkspaceIdForUser.mockResolvedValue('ws-1');
    encryptionService.decrypt.mockReturnValue('decrypted');
    jest
      .spyOn(service as never, 'connectedAccounts' as never)
      .mockResolvedValue([
        {
          ...buildTelegramUserAccount({
            id: 'tg-account-1',
            workspaceId: 'ws-1',
            apiId: '1',
            username: 'mainuser',
            firstName: 'Main',
            sessionEncrypted: 'sess',
            sessionIv: 'sessiv',
            sessionAuthTag: 'sesstag',
          }),
          telegramUserId: '190923',
        } as never,
      ] as never);
    jest
      .spyOn(service as never, 'findOne' as never)
      .mockResolvedValue({ id: 'channel-1', title: 'Смак Життя' } as never);
    jest
      .spyOn(service as never, 'runInitialImportBackfill' as never)
      .mockResolvedValue({ success: true } as never);
    jest
      .spyOn(service as never, 'ensureRequiredChannelSystemGroups' as never)
      .mockResolvedValue({
        advertise: { id: 'advertise-group-1' },
        systemBotPosts: { id: 'system-bot-posts-group-1' },
      } as never);
  });

  it.each(['channel', 'person'] as const)(
    'rejects an unmanaged Telegram %s before writing an import',
    async (kind) => {
      mtprotoClient.getPublicChannelInfo.mockResolvedValue(
        buildResolvedTelegramEntity({
          kind,
          isCreator: false,
          adminRights: null,
        }),
      );

      await expect(
        service.importChannel('user-1', { input: '@unmanaged_source' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).toHaveBeenCalledTimes(
        kind === 'channel' ? 1 : 0,
      );
    },
  );

  it('imports an invite-resolved channel, stores inviteLink and backfill metadata', async () => {
    mtprotoClient.importPrivateChannelInvite.mockResolvedValue(
      buildResolvedTelegramEntity({
        isCreator: true,
        telegramChatId: '123456',
        title: 'Смак Життя',
        username: null,
        description: 'About',
        participantsCount: 77,
        pendingJoinRequestsCount: 302,
        photoUrl: 'https://example.com/photo.jpg',
        inviteLink: 'https://t.me/+dtmYmT-l2Mo1Yzgy',
        joinedByInvite: true,
      }),
    );
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'channel-1' }),
      },
    };
    prisma.$transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(tx),
    );

    const result = await service.importChannel('user-1', {
      input: 'https://t.me/+dtmYmT-l2Mo1Yzgy',
    });

    expect(mtprotoClient.importPrivateChannelInvite).toHaveBeenCalled();
    expect(tx.telegramChannel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          telegramChatId: '123456',
          inviteLink: 'https://t.me/+dtmYmT-l2Mo1Yzgy',
          pendingJoinRequestsCount: 302,
        }),
      }),
    );
    expect(service.ensureRequiredChannelSystemGroups).toHaveBeenCalledWith(
      tx,
      'ws-1',
      'channel-1',
    );
    expect(sourceAccessService.recordDataSource).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          source: 'channel_import',
          inputType: 'invite',
          joinedByInvite: true,
        }),
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        id: 'channel-1',
        initialSync: { success: true },
      }),
    );
  });

  it('updates an existing canonical channel instead of creating a duplicate', async () => {
    mtprotoClient.findAccessibleChannelInfoByTitle.mockResolvedValue(
      buildResolvedTelegramEntity({
        isCreator: true,
        telegramChatId: '123456',
        title: 'Смак Життя',
        username: 'smak_zhyttia',
        description: 'About',
        participantsCount: 88,
        photoUrl: null,
        joinedByInvite: false,
      }),
    );
    jest
      .spyOn(service as never, 'findMatchingChannels' as never)
      .mockResolvedValue([
        {
          id: 'channel-1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          telegramChatId: '123456',
          adminLinks: [],
        },
      ] as never);
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      telegramChannel: {
        update: jest.fn().mockResolvedValue({ id: 'channel-1' }),
      },
    };
    prisma.$transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(tx),
    );

    await service.importChannel('user-1', { input: 'Смак Життя' });

    expect(tx.telegramChannel.update).toHaveBeenCalled();
  });

  it('keeps the same channel row when a public channel becomes private', async () => {
    mtprotoClient.importPrivateChannelInvite.mockResolvedValue(
      buildResolvedTelegramEntity({
        isCreator: true,
        telegramChatId: '123456',
        title: 'Смак Життя',
        username: null,
        description: 'Now private',
        participantsCount: 88,
        photoUrl: null,
        inviteLink: 'https://t.me/+AbC_123-xyz',
        joinedByInvite: false,
        accessMode: 'PRIVATE_JOIN_REQUEST',
        requiresJoinRequest: true,
        telegramAccessHash: '999',
      }),
    );
    jest
      .spyOn(service as never, 'findMatchingChannels' as never)
      .mockResolvedValue([
        buildTelegramChannel({
          id: 'channel-1',
          adminLinks: [{ id: 'admin-1' }],
          username: 'smak_zhyttia',
          telegramChatId: '123456',
        } as never),
      ] as never);
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      telegramChannel: {
        update: jest.fn().mockResolvedValue({ id: 'channel-1' }),
      },
    };
    prisma.$transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(tx),
    );

    await service.importChannel('user-1', {
      input: 'https://t.me/+AbC_123-xyz',
    });

    expect(tx.telegramChannel.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'channel-1',
          workspaceId: 'ws-1',
          telegramChatId: '123456',
        },
        data: expect.objectContaining({
          username: null,
          telegramChatId: '123456',
          accessMode: 'PRIVATE_JOIN_REQUEST',
          requiresJoinRequest: true,
          telegramAccessHash: '999',
        }),
      }),
    );
  });

  it('creates a new channel when a recycled username belongs to a different known chat', async () => {
    mtprotoClient.getPublicChannelInfo.mockResolvedValue(
      buildResolvedTelegramEntity({
        isCreator: true,
        telegramChatId: '512348',
        username: 'recycled_name',
      }),
    );
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      telegramChannel: {
        findMany: jest.fn(({ where }: Prisma.TelegramChannelFindManyArgs) =>
          Promise.resolve(
            where?.username === 'recycled_name' && !where.OR
              ? [{ id: 'old-channel', telegramChatId: '512349' }]
              : [],
          ),
        ),
        create: jest.fn().mockResolvedValue({ id: 'new-channel' }),
        update: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );

    await service.importChannel('user-1', { input: '@recycled_name' });

    expect(tx.telegramChannel.findMany.mock.calls[0]?.[0].where).toEqual({
      workspaceId: 'ws-1',
      telegramChatId: { in: ['512348', '-512348', '-100512348'] },
    });
    expect(tx.telegramChannel.findMany.mock.calls[1]?.[0].where).toEqual({
      workspaceId: 'ws-1',
      username: 'recycled_name',
      OR: [{ telegramChatId: null }, { telegramChatId: '' }],
    });
    expect(tx.telegramChannel.create).toHaveBeenCalledTimes(1);
    expect(tx.telegramChannel.update).not.toHaveBeenCalled();
  });

  it('does not use an administrator link from a username-only record as proof', async () => {
    mtprotoClient.getPublicChannelInfo.mockResolvedValue(
      buildResolvedTelegramEntity({
        telegramChatId: '512348',
        username: 'unbound_name',
        isCreator: false,
        adminRights: null,
      }),
    );
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      telegramChannel: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              id: 'unbound-channel',
              telegramChatId: null,
              adminLinks: [{ id: 'previous-admin' }],
            },
          ]),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );

    await expect(
      service.importChannel('user-1', { input: '@unbound_name' }),
    ).rejects.toThrow('must be an administrator');
    expect(tx.telegramChannel.create).not.toHaveBeenCalled();
    expect(tx.telegramChannel.update).not.toHaveBeenCalled();
  });

  it('uses the same lock for concurrent aliases and rereads the committed identity', async () => {
    const username = 'same_channel';
    for (const telegramChatId of ['512348', '-100512348']) {
      mtprotoClient.getPublicChannelInfo.mockResolvedValueOnce(
        buildResolvedTelegramEntity({
          telegramChatId,
          username,
          isCreator: true,
        }),
      );
    }
    let tail: Promise<unknown> = Promise.resolve();
    let saved:
      | { id: string; telegramChatId: string; createdAt: Date; adminLinks: [] }
      | undefined;
    const tx = {
      $executeRaw: jest.fn<Promise<number>, [Prisma.Sql]>(() =>
        Promise.resolve(0),
      ),
      telegramChannel: {
        findMany: jest.fn<
          Promise<Array<NonNullable<typeof saved>>>,
          [Prisma.TelegramChannelFindManyArgs]
        >(() => Promise.resolve(saved ? [saved] : [])),
        create: jest.fn(() => {
          saved = {
            id: 'one-channel',
            telegramChatId: '512348',
            createdAt: new Date(),
            adminLinks: [],
          };
          return Promise.resolve(saved);
        }),
        update: jest.fn(() => Promise.resolve(saved)),
      },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) => {
        const result = tail.then(() => callback(tx));
        tail = result.catch(() => undefined);
        return result;
      },
    );

    await Promise.all([
      service.importChannel('user-1', { input: '@same_channel' }),
      service.importChannel('user-1', { input: 'https://t.me/same_channel' }),
    ]);

    const key = JSON.stringify(['telegram-channel-import', 'ws-1', '512348']);
    expect(
      tx.$executeRaw.mock.calls.map(([statement]) => statement.values),
    ).toEqual([[key], [key]]);
    const aliasLookups = tx.telegramChannel.findMany.mock.calls.flatMap(
      ([query], index) =>
        query.where?.telegramChatId
          ? [tx.telegramChannel.findMany.mock.invocationCallOrder[index]]
          : [],
    );
    expect(aliasLookups).toHaveLength(2);
    for (const index of [0, 1]) {
      expect(tx.$executeRaw.mock.invocationCallOrder[index]).toBeLessThan(
        aliasLookups[index],
      );
    }
    expect(tx.telegramChannel.create).toHaveBeenCalledTimes(1);
    expect(tx.telegramChannel.update).toHaveBeenCalledTimes(1);
  });

  it('fails a public batch item when saved aliases would require merging records', async () => {
    const account = buildTelegramUserAccount({ workspaceId: 'ws-1' });
    jest.spyOn(service, 'connectedAccounts').mockResolvedValue([account]);
    prisma.$queryRaw
      .mockResolvedValueOnce([{ now: new Date() }])
      .mockResolvedValueOnce([
        { ...account, publicChannelImportRetryAfter: null },
      ]);
    mtprotoClient.getPublicChannelInfo.mockResolvedValue(
      buildResolvedTelegramEntity({
        isCreator: true,
        telegramChatId: '512348',
        username: 'duplicate_channel',
      }),
    );
    const merge = jest.spyOn(service, 'mergeDuplicateChannels');
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([account]),
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'existing-channel', telegramChatId: '512348' },
          { id: 'other-channel', telegramChatId: '-100512348' },
        ]),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );
    const onImported = jest.fn();

    await expect(
      publicImporter.importPublicChannel('user-1', '@duplicate_channel', {
        beforeLookup: jest.fn().mockResolvedValue(undefined),
        onImported,
      }),
    ).rejects.toMatchObject({
      response: { code: 'TELEGRAM_PUBLIC_CHANNEL_IMPORT_DUPLICATE_IDENTITY' },
    });
    expect(merge).not.toHaveBeenCalled();
    expect(tx.telegramChannel.create).not.toHaveBeenCalled();
    expect(tx.telegramChannel.update).not.toHaveBeenCalled();
    expect(service.ensureRequiredChannelSystemGroups).not.toHaveBeenCalled();
    expect(sourceAccessService.upsertAccess).not.toHaveBeenCalled();
    expect(onImported).not.toHaveBeenCalled();
  });

  it('keeps new public imports off a Telegram account during its saved cooldown', async () => {
    const now = new Date();
    const retryAt = new Date(now.getTime() + 42_000);
    const account = {
      ...buildTelegramUserAccount({ workspaceId: 'ws-1' }),
      publicChannelImportRetryAfter: retryAt,
    };
    jest.spyOn(service, 'connectedAccounts').mockResolvedValue([account]);
    prisma.$queryRaw.mockResolvedValueOnce([{ now }]);
    const onImported = jest.fn<
      Promise<void>,
      [Prisma.TransactionClient, string]
    >();

    await expect(
      publicImporter.importPublicChannel('user-1', '@next_public_channel', {
        beforeLookup: () => Promise.resolve(),
        onImported,
      }),
    ).rejects.toMatchObject({ retryAt, attempted: false });
    expect(mtprotoClient.getPublicChannelInfo).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(onImported).not.toHaveBeenCalled();
  });

  it('does not create a channel when resolution has no real telegramChatId', async () => {
    mtprotoClient.importPrivateChannelInvite.mockResolvedValue({
      kind: 'channel',
      telegramChatId: '',
      title: 'Preview only',
      username: null,
      description: null,
      photoUrl: null,
    });

    await expect(
      service.importChannel('user-1', {
        input: 'https://t.me/+preview_only',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    'https://other.invalid/t.me/+Exact_Invite',
    'Please import https://t.me/+Exact_Invite',
    'https://t.me/+Exact_Invite/suffix',
    'tg://join?invite=Exact_Invite&other=1',
  ])('does not use embedded or decorated private invites as Telegram actions', async (input) => {
    await expect(service.importChannel('user-1', { input })).rejects.toBeInstanceOf(BadRequestException);
    expect(mtprotoClient.importPrivateChannelInvite).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('joins an accessible private invite before importing its channel', async () => {
    mtprotoClient.importPrivateChannelInvite.mockResolvedValue(
      buildResolvedTelegramEntity({
        isCreator: true,
        telegramChatId: '445566',
        title: 'Private channel',
        username: null,
        joinedByInvite: true,
      }),
    );
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'channel-1' }),
      },
    };
    prisma.$transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(tx),
    );

    await service.importChannel('user-1', {
      input: 'https://t.me/+privateInvite',
    });

    expect(mtprotoClient.importPrivateChannelInvite).toHaveBeenCalledWith(
      expect.objectContaining({ inviteHash: 'privateInvite', expectedTelegramUserId: '190923' }),
      expect.objectContaining({ start: expect.any(Function), observeMembership: expect.any(Function) }),
    );
    expect(tx.telegramChannel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ telegramChatId: '445566' }),
      }),
    );
  });

  it('does not create a channel while Telegram awaits invite approval', async () => {
    mtprotoClient.importPrivateChannelInvite.mockRejectedValue(
      new ConflictException(
        'Join request was sent. Wait for approval and retry the import.',
      ),
    );

    await expect(
      service.importChannel('user-1', {
        input: 'https://t.me/+approvalOnly',
      }),
    ).rejects.toThrow('Join request was sent');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('tries another private import connection only after a proven pre-dispatch revocation', async () => {
    const accounts = ['420001', '420002'].map((telegramUserId) => ({
      ...buildTelegramUserAccount({ workspaceId: 'ws-1' }),
      telegramUserId,
    }));
    jest.spyOn(service as never, 'connectedAccounts' as never).mockResolvedValue(accounts as never);
    mtprotoClient.importPrivateChannelInvite
      .mockRejectedValueOnce(new PrivateInvitePreDispatchSessionRevoked())
      .mockRejectedValueOnce(new ConflictException('Waiting for confirmation'));

    await expect(service.importChannel('user-1', { input: 'https://t.me/+PrivateFixture' }))
      .rejects.toThrow('Waiting for confirmation');
    expect(mtprotoClient.importPrivateChannelInvite).toHaveBeenCalledTimes(2);
    expect(mtprotoClient.importPrivateChannelInvite).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ expectedTelegramUserId: accounts[1].telegramUserId }),
      expect.any(Object),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('falls back to another connected account when the preferred session is invalid', async () => {
    const primary = buildTelegramUserAccount({
      id: 'tg-account-invalid',
      sessionEncrypted: 'invalid-session',
      sessionIv: 'invalid-iv',
      sessionAuthTag: 'invalid-tag',
    });
    const fallback = buildTelegramUserAccount({
      id: 'tg-account-fallback',
      sessionEncrypted: 'fallback-session',
      sessionIv: 'fallback-iv',
      sessionAuthTag: 'fallback-tag',
    });
    jest
      .spyOn(service as never, 'connectedAccounts' as never)
      .mockResolvedValue([primary, fallback] as never);
    const markInvalidSession = jest
      .spyOn(service as never, 'markInvalidSession' as never)
      .mockResolvedValue(true as never);
    mtprotoClient.getPublicChannelInfo
      .mockRejectedValueOnce(new Error('406: AUTH_KEY_DUPLICATED'))
      .mockResolvedValueOnce(
        buildResolvedTelegramEntity({
          isCreator: true,
          telegramChatId: '1885418686',
          title: 'Етикет_ка',
          username: 'etiket_k',
        }),
      );
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'channel-1' }),
      },
    };
    prisma.$transaction.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(tx),
    );

    await service.importChannel('user-1', {
      input: 'http://t.me/etiket_k',
    });

    expect(markInvalidSession).toHaveBeenCalledWith(
      'tg-account-invalid',
      expect.any(Error),
    );
    expect(mtprotoClient.getPublicChannelInfo).toHaveBeenCalledTimes(2);
    expect(sourceAccessService.recordDataSource).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 'tg-account-fallback' }),
    );
  });

  it('imports unique channel links in one batch and preserves partial successes', async () => {
    const channel = {
      id: 'channel-1',
      title: 'First',
      initialSync: { success: true, skipped: true },
    };
    jest
      .spyOn(service, 'importChannel')
      .mockResolvedValueOnce(channel)
      .mockRejectedValueOnce(new BadRequestException('Invalid invite'));
    const onProgress = jest.fn();

    const result = await service.importChannels(
      'user-1',
      [' https://t.me/first ', 'https://t.me/first', 'https://t.me/+bad'],
      onProgress,
    );

    expect(service.importChannel).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      channels: [channel],
      failures: [{ input: 'https://t.me/+bad', error: 'Invalid invite' }],
    });
    expect(onProgress).toHaveBeenCalledTimes(2);
    expect(onProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ input: 'https://t.me/+bad', success: false }),
      2,
      2,
    );
  });
});

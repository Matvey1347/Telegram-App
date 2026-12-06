import { TelegramChannelHistoricalSyncService } from './telegram-channel-historical-sync.service';

function harness(alternateCount: number | null, alternateChat = '123') {
  const primary = {
    kind: 'channel',
    telegramChatId: '123',
    pendingJoinRequestsCount: null,
    pendingJoinRequestsError: 'CHAT_ADMIN_REQUIRED',
  };
  const prisma = {
    $queryRaw: jest
      .fn()
      .mockResolvedValue([
        { id: 'fixture', observedAt: new Date('2026-12-06T00:00:00Z') },
      ]),
    $transaction: jest.fn(),
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'channel',
        username: null,
        telegramChatId: '123',
      }),
      update: jest
        .fn<
          Promise<Record<string, unknown>>,
          [{ data: Record<string, unknown> }]
        >()
        .mockImplementation(({ data }) =>
          Promise.resolve({
            title: 'Channel',
            currentSubscribersCount: 100,
            pendingJoinRequestsCount: 99,
            ...data,
          }),
        ),
    },
  };
  prisma.$transaction.mockImplementation(
    (callback: (tx: typeof prisma) => Promise<unknown>) => callback(prisma),
  );
  const mtproto = {
    getPublicChannelInfo: jest
      .fn()
      .mockResolvedValueOnce(primary)
      .mockResolvedValueOnce({
        kind: 'channel',
        telegramChatId: alternateChat,
        pendingJoinRequestsCount: alternateCount,
      }),
  };
  const sources = {
    sourcesForChannel: jest.fn().mockResolvedValue([
      {
        sourceId: 'alternate',
        sourceType: 'MTPROTO',
        permissions: { canManageInviteLinks: true },
      },
    ]),
    recordDataSource: jest.fn(),
  };
  const access = {
    mtprotoChannelReference: jest
      .fn()
      .mockReturnValue({ telegramChatId: '123' }),
    accountCredentials: jest
      .fn()
      .mockImplementation((account: { id: string }) => ({
        apiId: '1',
        apiHash: 'fixture',
        session: account.id,
      })),
    connectedAccount: jest.fn().mockResolvedValue({ id: 'alternate' }),
    channelIdentityPatch: jest
      .fn()
      .mockImplementation(
        (info: { pendingJoinRequestsCount?: number | null }) =>
          info.pendingJoinRequestsCount == null
            ? {}
            : { pendingJoinRequestsCount: info.pendingJoinRequestsCount },
      ),
    sourceDisplayName: jest.fn().mockReturnValue('Primary'),
  };
  const service = new TelegramChannelHistoricalSyncService(
    prisma as never,
    mtproto as never,
    sources as never,
    { normalizeChatId: (id: string) => id } as never,
    access as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, prisma, mtproto, sources, access };
}

describe('pending request account recovery', () => {
  it('uses a connected alternative with invite permissions and persists its verified count', async () => {
    const h = harness(76);
    const result = await h.service.syncPublicChannelInfo(
      'workspace',
      'channel',
      { id: 'primary', workspaceId: 'workspace' } as never,
    );
    expect(result).toMatchObject({
      pendingJoinRequestsCount: 76,
      pendingJoinRequestsVerified: true,
      pendingJoinRequestsSourceId: 'alternate',
    });
    expect(
      (
        h.prisma.telegramChannel.update.mock.calls as Array<
          [{ data: Record<string, unknown> }]
        >
      )[0][0].data,
    ).toMatchObject({
      pendingJoinRequestsCount: 76,
    });
    expect(h.access.connectedAccount).toHaveBeenCalledWith(
      'workspace',
      'channel',
      'alternate',
    );
  });
  it('uses a photo from the verified alternate when the primary response has only the queue', async () => {
    const h = harness(null);
    h.mtproto.getPublicChannelInfo
      .mockReset()
      .mockResolvedValueOnce({
        kind: 'channel',
        telegramChatId: '123',
        pendingJoinRequestsCount: 76,
        photoUrl: null,
      })
      .mockResolvedValueOnce({
        kind: 'channel',
        telegramChatId: '123',
        pendingJoinRequestsCount: 91,
        photoUrl: 'data:image/jpeg;base64,dGVzdA==',
      });
    await h.service.syncPublicChannelInfo('workspace', 'channel', {
      id: 'primary',
      workspaceId: 'workspace',
    } as never);
    expect(h.access.channelIdentityPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        pendingJoinRequestsCount: 76,
        photoUrl: 'data:image/jpeg;base64,dGVzdA==',
      }),
    );
  });

  it('keeps an existing photo without using a second Telegram account', async () => {
    const h = harness(null);
    h.prisma.telegramChannel.findFirst.mockResolvedValueOnce({
      id: 'channel',
      username: null,
      telegramChatId: '123',
      photoUrl: 'existing-avatar',
    } as never);
    h.mtproto.getPublicChannelInfo.mockReset().mockResolvedValueOnce({
      kind: 'channel',
      telegramChatId: '123',
      pendingJoinRequestsCount: 0,
      photoUrl: null,
    });
    await h.service.syncPublicChannelInfo('workspace', 'channel', {
      id: 'primary',
      workspaceId: 'workspace',
    } as never);
    expect(h.sources.sourcesForChannel).not.toHaveBeenCalled();
    expect(
      (
        h.prisma.telegramChannel.update.mock.calls as Array<
          [{ data: Record<string, unknown> }]
        >
      )[0][0].data,
    ).not.toHaveProperty('photoUrl');
  });

  it.each([
    [null, '123'],
    [0, 'different-channel'],
  ])(
    'preserves prior count when alternative gives %s for %s',
    async (count, chat) => {
      const h = harness(count, chat);
      const result = await h.service.syncPublicChannelInfo(
        'workspace',
        'channel',
        { id: 'primary', workspaceId: 'workspace' } as never,
      );
      expect(result).toMatchObject({
        pendingJoinRequestsCount: null,
        pendingJoinRequestsVerified: false,
      });
      expect(
        (
          h.prisma.telegramChannel.update.mock.calls as Array<
            [{ data: Record<string, unknown> }]
          >
        )[0][0].data,
      ).not.toHaveProperty('pendingJoinRequestsCount');
      expect(h.sources.recordDataSource).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'PARTIAL' }),
        h.prisma,
        expect.any(Date),
      );
    },
  );
});

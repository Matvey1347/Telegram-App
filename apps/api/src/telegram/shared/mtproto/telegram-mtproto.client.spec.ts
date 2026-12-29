import { BadRequestException, ConflictException } from '@nestjs/common';
import { Api, TelegramClient } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';

describe('TelegramMtprotoClient import resolution', () => {
  let client: TelegramMtprotoClient;
  let fakeClient: {
    invoke: jest.Mock;
    getEntity: jest.Mock;
    getDialogs: jest.Mock;
    getInputEntity: jest.Mock;
    getMessages: jest.Mock;
    getMe: jest.Mock;
  };

  beforeEach(() => {
    client = new TelegramMtprotoClient();
    fakeClient = {
      invoke: jest.fn(),
      getEntity: jest.fn(),
      getDialogs: jest.fn(),
      getInputEntity: jest.fn(),
      getMessages: jest.fn().mockResolvedValue([]),
      getMe: jest.fn(),
    };
    jest
      .spyOn(client as never, 'createClient' as never)
      .mockResolvedValue(fakeClient as never);
    jest
      .spyOn(client as never, 'closeClient' as never)
      .mockResolvedValue(undefined as never);
    jest
      .spyOn(client as never, 'profilePhotoDataUrl' as never)
      .mockResolvedValue(null as never);
  });

  it('reads the acknowledged photo by exact ID and preserves raw entity flags', async () => {
    const channel = { telegramChatId: '42' };
    const peer = {};
    jest.spyOn(client, 'resolveStoredChannel').mockResolvedValue({ entity: peer } as never);
    const quote = new Api.MessageEntityBlockquote({ offset: 0, length: 5, collapsed: true });
    fakeClient.getMessages.mockResolvedValue([
      { id: 11, media: new Api.MessageMediaPhoto({}), message: 'Hello', entities: [quote] },
    ]);
    await expect(client.getPublishedPhotoCaption({
      apiId: '1', apiHash: 'test', session: 'test', channel, messageId: '11',
    })).resolves.toEqual({ text: 'Hello', entities: [quote] });
    expect(fakeClient.getMessages.mock.calls).toEqual([[peer, { ids: [11] }]]);
  });

  it('distinguishes a Rich Message from an ordinary caption when requested', async () => {
    const channel = { telegramChatId: '42' };
    jest
      .spyOn(client, 'resolveStoredChannel')
      .mockResolvedValue({ entity: {} } as never);
    fakeClient.getMessages.mockResolvedValue([
      { id: 11, message: '', entities: [], richMessage: {} },
    ]);
    await expect(
      client.getPublishedPhotoCaption({
        apiId: '1', apiHash: 'test', session: 'test', channel,
        messageId: '11', allowText: true, includeRichType: true,
      }),
    ).resolves.toEqual({ text: '', entities: [], isRich: true, isPhoto: false });
  });

  it('re-resolves the same channel after an explicit invalid peer rejection during deletion', async () => {
    const channel = { telegramChatId: '42', telegramAccessHash: '5' };
    const first = new Api.InputPeerChannel({ channelId: returnBigInt('42'), accessHash: returnBigInt('5') });
    const refreshed = new Api.InputPeerChannel({ channelId: returnBigInt('42'), accessHash: returnBigInt('9') });
    const resolve = jest.spyOn(client as never, 'resolveStoredChannel' as never)
      .mockResolvedValueOnce({ peer: first, channel: { isCreator: true } } as never)
      .mockResolvedValueOnce({ peer: refreshed, channel: { isCreator: true } } as never);
    fakeClient.invoke.mockRejectedValueOnce(Object.assign(new Error('Invalid peer'), { errorMessage: 'CHANNEL_INVALID' }))
      .mockResolvedValueOnce({});
    await client.deletePublishedMessages({ apiId: '1', apiHash: 'test', session: 'test', channel, messageIds: ['11'] });
    expect(resolve).toHaveBeenNthCalledWith(2, fakeClient, { ...channel, telegramAccessHash: null });
    expect(fakeClient.invoke).toHaveBeenNthCalledWith(2, expect.objectContaining({ channel: refreshed, id: [11] }));
  });

  it('asks again which messages may go before the retry with a refreshed peer', async () => {
    const channel = { telegramChatId: '42', telegramAccessHash: '5' };
    const peer = new Api.InputPeerChannel({ channelId: returnBigInt('42'), accessHash: returnBigInt('5') });
    jest.spyOn(client as never, 'resolveStoredChannel' as never)
      .mockResolvedValue({ peer, channel: { isCreator: true } } as never);
    fakeClient.invoke.mockRejectedValueOnce(Object.assign(new Error('Invalid peer'), { errorMessage: 'CHANNEL_INVALID' }))
      .mockResolvedValueOnce({});
    const keep = jest.fn().mockResolvedValueOnce(['11', '12']).mockResolvedValueOnce(['12']);
    const params = { apiId: '1', apiHash: 'test', session: 'test', channel, messageIds: ['11', '12'], keep };
    await expect(client.deletePublishedMessages(params)).resolves.toEqual(['12']);
    expect(fakeClient.invoke.mock.calls.map(([request]) => (request as { id: number[] }).id)).toEqual([[11, 12], [12]]);
    fakeClient.invoke.mockClear();
    keep.mockResolvedValueOnce([]);
    await expect(client.deletePublishedMessages(params)).resolves.toEqual([]);
    expect(fakeClient.invoke).not.toHaveBeenCalled();
  });

  it('downloads the current account avatar through the authorized session', async () => {
    const me = new Api.User({
      id: returnBigInt('42'),
      firstName: 'Admin',
      username: 'tgManage770',
      self: true,
    });
    fakeClient.getMe.mockResolvedValue(me);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.users.GetFullUser) return { users: [me] };
      if (request instanceof Api.help.GetConfig) return {};
      throw new Error('Unexpected invoke');
    });
    jest
      .spyOn(client as never, 'profilePhotoDataUrl' as never)
      .mockResolvedValue('data:image/jpeg;base64,telegram-avatar' as never);

    await expect(
      client.getAccountProfile({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    ).resolves.toMatchObject({
      username: 'tgManage770',
      photoUrl: 'data:image/jpeg;base64,telegram-avatar',
    });
  });

  it('downloads real Telegram avatars for the admin channel review payload', async () => {
    const publicEntity = {
      creator: true,
      username: 'public_channel',
      photo: { className: 'ChatPhoto' },
    };
    fakeClient.getDialogs.mockResolvedValue([
      {
        id: returnBigInt('1001'),
        isChannel: true,
        title: 'Public channel',
        entity: publicEntity,
      },
      {
        id: returnBigInt('1002'),
        isChannel: true,
        title: 'Private channel',
        entity: { creator: true, username: null },
      },
    ]);
    jest
      .spyOn(client as never, 'getAccountProfileFromClient' as never)
      .mockResolvedValue({ id: '42', photoUrl: null } as never);
    const downloadPhoto = jest
      .spyOn(client as never, 'profilePhotoDataUrl' as never)
      .mockResolvedValue('data:image/jpeg;base64,real-channel-avatar' as never);

    await expect(
      client.getAdminChannelsWithProfile({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    ).resolves.toMatchObject({
      channels: [
        {
          title: 'Public channel',
          photoUrl: 'data:image/jpeg;base64,real-channel-avatar',
        },
        { title: 'Private channel', photoUrl: null },
      ],
    });
    expect(downloadPhoto).toHaveBeenCalledWith(fakeClient, publicEntity, false);
  });

  it('finds a stored channel without an access hash far below the newest dialogs', async () => {
    const farChannel = new Api.Channel({
      id: returnBigInt('4322921655'),
      title: 'Far channel',
      accessHash: returnBigInt('7'),
      photo: new Api.ChatPhotoEmpty(),
      date: 0,
    });
    const peer = new Api.InputPeerChannel({
      channelId: returnBigInt('4322921655'),
      accessHash: returnBigInt('7'),
    });
    const dialogs = Array.from({ length: 450 }, (_, index) => ({
      title: index === 350 ? 'Far channel' : `Chat ${index}`,
      entity: index === 350 ? farChannel : { className: 'User' },
    }));
    fakeClient.getDialogs.mockImplementation(
      async (params: { limit?: number }) =>
        dialogs.slice(0, params.limit ?? dialogs.length),
    );
    fakeClient.getInputEntity.mockImplementation(async (ref: unknown) => {
      if (ref === farChannel) return peer;
      throw new Error('not found');
    });
    jest
      .spyOn(
        (client as never as { channelMetadata: { describeEntity: unknown } })
          .channelMetadata as never,
        'describeEntity' as never,
      )
      .mockResolvedValue({ telegramChatId: '-1004322921655' } as never);

    const resolved = await client.resolveStoredChannel(fakeClient as never, {
      telegramChatId: '-1004322921655',
      telegramAccessHash: null,
      username: null,
    } as never);

    expect(resolved.peer).toBe(peer);
  });

  it('finds admin channels that sit beyond the 200 most recent dialogs', async () => {
    const dialogs = Array.from({ length: 450 }, (_, index) => ({
      id: returnBigInt(String(5000 + index)),
      isChannel: index === 300,
      title: index === 300 ? 'Old admin channel' : `Chat ${index}`,
      entity: index === 300 ? { creator: false, adminRights: {} } : {},
    }));
    fakeClient.getDialogs.mockImplementation(
      async (params: { limit?: number }) =>
        dialogs.slice(0, params.limit ?? dialogs.length),
    );
    jest
      .spyOn(client as never, 'getAccountProfileFromClient' as never)
      .mockResolvedValue({ id: '42', photoUrl: null } as never);

    const result = await client.getAdminChannelsWithProfile(
      { apiId: '1', apiHash: 'hash', session: 'session' },
      { includeChannelPhotos: false },
    );

    expect(result.channels.map((channel) => channel.title)).toEqual([
      'Old admin channel',
    ]);
    expect(result.complete).toBe(true);
  });

  it('loads one historical invite link from its selected channel with creator data', async () => {
    const peer = new Api.InputPeerChannel({
      channelId: returnBigInt('123456'),
      accessHash: returnBigInt('7'),
    });
    const creator = new Api.User({
      id: returnBigInt('42'),
      firstName: '😇',
      username: 'legacy_owner',
    });
    jest
      .spyOn(client as never, 'resolveStoredChannel' as never)
      .mockResolvedValue({
        peer,
        entity: {},
        channel: {},
      } as never);
    jest
      .spyOn(client as never, 'profilePhotoDataUrl' as never)
      .mockResolvedValue('data:image/jpeg;base64,emoji-avatar' as never);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetExportedChatInvite) {
        return {
          invite: {
            link: 'https://t.me/+legacy',
            title: 'Legacy invite',
            adminId: returnBigInt('42'),
            date: 1_735_689_600,
            usage: 3,
            requested: 1,
            requestNeeded: true,
            permanent: true,
          },
          users: [creator],
        };
      }
      if (request instanceof Api.messages.GetChatInviteImporters) {
        return {
          count: 3,
          importers: [
            { userId: returnBigInt('100'), date: 1_735_776_000 },
            { userId: returnBigInt('101'), date: 1_735_689_600 },
            { userId: returnBigInt('102'), date: 1_735_603_200 },
          ],
          users: [],
        };
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.getChannelInviteLink({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channel: { telegramChatId: '123456', telegramAccessHash: '7' },
        inviteLink: 'https://telegram.me/+legacy?source=old',
        joinedFrom: new Date('2025-01-01T12:00:00.000Z'),
        joinedUntil: new Date('2025-01-03T00:00:00.000Z'),
        includePendingSince: true,
      }),
    ).resolves.toMatchObject({
      url: 'https://t.me/+legacy',
      title: 'Legacy invite',
      telegramCreatorUserId: '42',
      creatorUsername: 'legacy_owner',
      creatorFirstName: '😇',
      creatorPhotoUrl: 'data:image/jpeg;base64,emoji-avatar',
      usage: 3,
      requested: 1,
      joinedReadStartedAt: expect.any(Date),
      joinedReadFinishedAt: expect.any(Date),
      requestedReadStartedAt: expect.any(Date),
      requestedReadFinishedAt: expect.any(Date),
      permanent: true,
      joinedWithinPeriod: 1,
      pendingWithinPeriod: 1,
    });
    expect(fakeClient.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        requested: true,
        link: 'https://t.me/+legacy',
      }),
    );
    const photo = jest.spyOn(client, 'getInviteAdminPhotoUrl');
    await expect(client.getChannelInviteLink({
      apiId: '1', apiHash: 'hash', session: 'session',
      channel: { telegramChatId: '123456', telegramAccessHash: '7' },
      inviteLink: 'https://t.me/+legacy', skipCreatorPhoto: true,
    } as never)).resolves.toMatchObject({ creatorPhotoUrl: null, creatorPhotoObserved: false });
    expect(photo).not.toHaveBeenCalled();
    await expect(client.getChannelInviteLink({
      apiId: '1', apiHash: 'hash', session: 'session',
      channel: { telegramChatId: '123456', telegramAccessHash: '7' },
      inviteLink: 'https://t.me/+legacy', preferLivePending: true,
    })).resolves.toMatchObject({ requested: 3, requestedObserved: true, requestedReadStartedAt: expect.any(Date), requestedReadFinishedAt: expect.any(Date) });
    const previousInvoke = fakeClient.invoke.getMockImplementation()!;
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (
        request instanceof Api.messages.GetChatInviteImporters &&
        request.requested
      ) {
        throw new Error('Temporary Telegram failure');
      }
      return previousInvoke(request);
    });
    await expect(client.getChannelInviteLink({
      apiId: '1', apiHash: 'hash', session: 'session',
      channel: { telegramChatId: '123456', telegramAccessHash: '7' },
      inviteLink: 'https://t.me/+legacy', preferLivePending: true,
    })).resolves.toMatchObject({ requestedObserved: false });
    await expect(
      client.getChannelInviteLink({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channel: { telegramChatId: '123456', telegramAccessHash: '7' },
        inviteLink: 'https://telegram.me/+legacy',
        joinedFrom: new Date('2025-01-01T12:00:00.000Z'),
        joinedUntil: new Date('2025-01-03T00:00:00.000Z'),
        includePendingSince: true,
      }),
    ).resolves.toMatchObject({
      joinedWithinPeriod: 1,
      pendingWithinPeriod: null,
    });
    expect(fakeClient.invoke).toHaveBeenCalledWith(
      expect.objectContaining({ link: 'https://t.me/+legacy' }),
    );
  });

  it('reads exact-link importers when Telegram hides a former admin export', async () => {
    const entity = new Api.Channel({
      id: returnBigInt('123456'), title: 'Channel', accessHash: returnBigInt('7'), broadcast: true,
    } as any);
    fakeClient.getEntity.mockResolvedValue(entity);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetExportedChatInvite)
        throw Object.assign(new Error('Telegram refused the export lookup'), { errorMessage: 'CHAT_ADMIN_REQUIRED' });
      if (request instanceof Api.messages.GetChatInviteImporters && request.link === 'https://t.me/+legacy')
        return { count: request.requested ? 83 : 11 };
      throw new Error('Unexpected invoke');
    });
    await expect(client.getChannelInviteLink({
      apiId: '1', apiHash: 'hash', session: 'session',
      channel: { telegramChatId: '123456', telegramAccessHash: '7' },
      inviteLink: 'https://t.me/+legacy',
      knownInvite: {
        url: 'https://t.me/+legacy', title: 'Legacy', telegramCreatorUserId: '42',
        creatorFirstName: null, creatorLastName: null, creatorUsername: null, creatorPhotoUrl: null,
        createdAt: null, startDate: null, expireDate: null, usageLimit: null,
        requestNeeded: true, permanent: false, revoked: false,
      },
    })).resolves.toMatchObject({ usage: 11, requested: 83, usageObserved: true, requestedObserved: true });
  });

  it('does not request importers after the exact-link read times out', async () => {
    const entity = new Api.Channel({
      id: returnBigInt('123456'), title: 'Channel', accessHash: returnBigInt('7'), broadcast: true,
    } as any);
    fakeClient.getEntity.mockResolvedValue(entity);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetExportedChatInvite)
        throw new Error('Telegram invite-link lookup timed out');
      if (request instanceof Api.messages.GetChatInviteImporters) return { count: 10 };
      throw new Error('Unexpected invoke');
    });
    await expect(client.getChannelInviteLink({
      apiId: '1', apiHash: 'hash', session: 'session',
      channel: { telegramChatId: '123456', telegramAccessHash: '7' },
      inviteLink: 'https://t.me/+legacy',
      knownInvite: {
        url: 'https://t.me/+legacy', title: 'Legacy', telegramCreatorUserId: '42',
        creatorFirstName: null, creatorLastName: null, creatorUsername: null, creatorPhotoUrl: null,
        createdAt: null, startDate: null, expireDate: null, usageLimit: null,
        requestNeeded: true, permanent: false, revoked: false,
      },
    })).rejects.toThrow();
    const calls = fakeClient.invoke.mock.calls;
    const timeoutAt = calls.findIndex(([request]) => request instanceof Api.messages.GetExportedChatInvite);
    expect(timeoutAt).toBeGreaterThanOrEqual(0);
    expect(calls.slice(timeoutAt + 1).filter(([request]) => request instanceof Api.messages.GetChatInviteImporters)).toHaveLength(0);
  });

  it('does not read the next counter after an importer timeout', async () => {
    const peer = new Api.InputPeerChannel({ channelId: returnBigInt('123456'), accessHash: returnBigInt('7') });
    const creator = new Api.User({ id: returnBigInt('42'), firstName: 'Owner' });
    jest.spyOn(client as never, 'resolveStoredChannel' as never)
      .mockResolvedValue({ peer, entity: {}, channel: {} } as never);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetExportedChatInvite)
        return { invite: { link: 'https://t.me/+legacy', adminId: returnBigInt('42'), requestNeeded: true }, users: [creator] };
      if (request instanceof Api.messages.GetChatInviteImporters)
        throw new Error('Telegram invite-link counter lookup timed out');
      return { users: [creator] };
    });
    await expect(client.getChannelInviteLink({
      apiId: '1', apiHash: 'hash', session: 'session',
      channel: { telegramChatId: '123456', telegramAccessHash: '7' },
      inviteLink: 'https://t.me/+legacy', preferLivePending: true,
    })).rejects.toThrow('timed out');
    expect(fakeClient.invoke.mock.calls.filter(([request]) => request instanceof Api.messages.GetChatInviteImporters)).toHaveLength(1);
  });

  it('does not read counters after the creator lookup times out', async () => {
    const peer = new Api.InputPeerChannel({ channelId: returnBigInt('123456'), accessHash: returnBigInt('7') });
    const creator = new Api.User({ id: returnBigInt('42'), accessHash: returnBigInt('43'), firstName: 'Owner' });
    jest.spyOn(client as never, 'resolveStoredChannel' as never)
      .mockResolvedValue({ peer, entity: {}, channel: {} } as never);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetExportedChatInvite)
        return { invite: { link: 'https://t.me/+legacy', adminId: returnBigInt('42'), requestNeeded: true }, users: [creator] };
      if (request instanceof Api.users.GetFullUser) throw new Error('Telegram invite creator profile lookup timed out');
      if (request instanceof Api.messages.GetChatInviteImporters) return { count: 10 };
      throw new Error('Unexpected invoke');
    });
    await expect(client.getChannelInviteLink({
      apiId: '1', apiHash: 'hash', session: 'session',
      channel: { telegramChatId: '123456', telegramAccessHash: '7' },
      inviteLink: 'https://t.me/+legacy', preferLivePending: true,
    })).rejects.toThrow('timed out');
    expect(fakeClient.invoke.mock.calls.filter(([request]) => request instanceof Api.messages.GetChatInviteImporters)).toHaveLength(0);
  });

  it('does not try another admin identity after resolution times out', async () => {
    const peer = new Api.InputPeerChannel({ channelId: returnBigInt('123456'), accessHash: returnBigInt('7') });
    const creator = new Api.User({ id: returnBigInt('42'), username: 'owner', firstName: 'Owner' });
    jest.spyOn(client as never, 'resolveStoredChannel' as never)
      .mockResolvedValue({ peer, entity: {}, channel: {} } as never);
    fakeClient.getInputEntity.mockRejectedValue(new Error('Telegram admin entity resolution timed out'));
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetExportedChatInvite)
        return { invite: { link: 'https://t.me/+legacy', adminId: returnBigInt('42'), requestNeeded: true }, users: [creator] };
      if (request instanceof Api.messages.GetChatInviteImporters) return { count: 10 };
      throw new Error('Unexpected invoke');
    });
    await expect(client.getChannelInviteLink({
      apiId: '1', apiHash: 'hash', session: 'session',
      channel: { telegramChatId: '123456', telegramAccessHash: '7' }, inviteLink: 'https://t.me/+legacy',
    })).rejects.toThrow('timed out');
    expect(fakeClient.getInputEntity).toHaveBeenCalledTimes(1);
    expect(fakeClient.invoke.mock.calls.filter(([request]) => request instanceof Api.messages.GetChatInviteImporters)).toHaveLength(0);
  });

  it('dates the known zero pending count when an exported direct link is hidden', async () => {
    const entity = new Api.Channel({ id: returnBigInt('123456'), title: 'Channel', accessHash: returnBigInt('7'), broadcast: true } as any);
    fakeClient.getEntity.mockResolvedValue(entity);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.GetExportedChatInvite) throw Object.assign(new Error('refused'), { errorMessage: 'CHAT_ADMIN_REQUIRED' });
      if (request instanceof Api.messages.GetChatInviteImporters) return { count: 11 };
      throw new Error('Unexpected invoke');
    });
    await expect(client.getChannelInviteLink({ apiId: '1', apiHash: 'hash', session: 'session', channel: { telegramChatId: '123456', telegramAccessHash: '7' }, inviteLink: 'https://t.me/+legacy', knownInvite: { url: 'https://t.me/+legacy', title: 'Legacy', telegramCreatorUserId: '42', creatorFirstName: null, creatorLastName: null, creatorUsername: null, creatorPhotoUrl: null, createdAt: null, startDate: null, expireDate: null, usageLimit: null, requestNeeded: false, permanent: false, revoked: false } })).resolves.toMatchObject({ requested: 0, requestedObserved: true, requestedReadStartedAt: expect.any(Date), requestedReadFinishedAt: expect.any(Date) });
  });

  it('resolves a public username to a real entity', async () => {
    const entity = new Api.Channel({
      id: '123456' as any,
      title: 'Public Channel',
      accessHash: '1' as any,
      broadcast: true,
      creator: true,
      megagroup: false,
      username: 'public_channel',
    } as unknown as any);
    fakeClient.getEntity.mockResolvedValue(entity);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.channels.GetFullChannel) {
        return {
          fullChat: {
            about: 'About',
            participantsCount: 10,
            requestsPending: 302,
          },
        };
      }
      if (request instanceof Api.messages.GetChatInviteImporters) {
        return { count: 0, importers: [], users: [] };
      }
      throw new Error('Unexpected invoke');
    });

    const result = await client.getPublicChannelInfo({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: '@public_channel',
    });

    expect(result).toMatchObject({
      kind: 'channel',
      isCreator: true,
      adminRights: null,
      telegramChatId: '123456',
      title: 'Public Channel',
      username: 'public_channel',
      description: 'About',
      participantsCount: 10,
      pendingJoinRequestsCount: 0,
    });
  });

  it('imports an invite-only channel preview after Telegram sends a join request', async () => {
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.CheckChatInvite) {
        return new Api.ChatInvite({
          title: 'Approval-only channel',
          about: 'Preview available before approval',
          participantsCount: 42,
          requestNeeded: true,
        } as never);
      }
      if (request instanceof Api.messages.ImportChatInvite) {
        const error = new Error('INVITE_REQUEST_SENT');
        Object.assign(error, { errorMessage: 'INVITE_REQUEST_SENT' });
        throw error;
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.getPublicChannelInfo({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channelRef: 'https://t.me/+approvalOnly',
        inviteHash: 'approvalOnly',
      }),
    ).resolves.toMatchObject({
      kind: 'channel',
      telegramChatId: '',
      title: 'Approval-only channel',
      description: 'Preview available before approval',
      participantsCount: 42,
      inviteLink: 'https://t.me/+approvalOnly',
      accessMode: 'PRIVATE_JOIN_REQUEST',
      requiresJoinRequest: true,
    });
  });

  it('joins a private invite and resolves the channel returned by Telegram', async () => {
    const entity = new Api.Channel({
      id: '7654' as any,
      title: 'Private channel',
      accessHash: '111' as any,
      broadcast: true,
      megagroup: false,
    } as unknown as any);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.ImportChatInvite) {
        return { chats: [entity], users: [] };
      }
      if (request instanceof Api.channels.GetFullChannel) {
        return { fullChat: { about: 'Private about', participantsCount: 12 } };
      }
      if (request instanceof Api.messages.GetChatInviteImporters) {
        return { count: 0, importers: [], users: [] };
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.joinPrivateChannelByInvite({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channelRef: 'https://t.me/+privateHash',
        inviteHash: 'privateHash',
      }),
    ).resolves.toMatchObject({
      telegramChatId: '7654',
      title: 'Private channel',
      joinedByInvite: true,
    });
    expect(fakeClient.invoke).toHaveBeenCalledWith(
      expect.any(Api.messages.ImportChatInvite),
    );
  });

  it('reports a pending join request without fabricating a channel', async () => {
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.ImportChatInvite) {
        const error = new Error('INVITE_REQUEST_SENT');
        Object.assign(error, { errorMessage: 'INVITE_REQUEST_SENT' });
        throw error;
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.joinPrivateChannelByInvite({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channelRef: 'https://t.me/+approvalOnly',
        inviteHash: 'approvalOnly',
      }),
    ).rejects.toThrow('Join request was sent. Wait for approval');
  });

  it('preserves stored state when live queue lookup fails', async () => {
    const entity = new Api.Channel({
      id: '123456' as any,
      title: 'Public Channel',
      accessHash: '1' as any,
      broadcast: true,
      megagroup: false,
      username: 'public_channel',
    } as unknown as any);
    fakeClient.getEntity.mockResolvedValue(entity);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.channels.GetFullChannel) {
        return { fullChat: { participantsCount: 10, requestsPending: 302 } };
      }
      if (request instanceof Api.messages.GetChatInviteImporters) {
        throw new Error('CHAT_ADMIN_REQUIRED');
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.getPublicChannelInfo({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channelRef: '@public_channel',
      }),
    ).resolves.toMatchObject({ pendingJoinRequestsCount: null });
  });

  it('handles ChatInviteAlready without importing again', async () => {
    const entity = new Api.Channel({
      id: '555' as any,
      title: 'Joined Channel',
      accessHash: '1' as any,
      broadcast: true,
      megagroup: false,
    } as unknown as any);
    const invite = new Api.ChatInviteAlready({ chat: entity });
    fakeClient.getEntity.mockResolvedValue(entity);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.CheckChatInvite) return invite;
      if (request instanceof Api.channels.GetFullChannel) {
        return { fullChat: { about: 'Invite about', participantsCount: 42 } };
      }
      if (request instanceof Api.messages.ImportChatInvite) {
        throw new Error('ImportChatInvite should not be called');
      }
      throw new Error('Unexpected invoke');
    });

    const result = await client.getPublicChannelInfo({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: 'https://t.me/+abc123',
      inviteHash: 'abc123',
    });

    expect(result).toMatchObject({
      kind: 'channel',
      telegramChatId: '555',
      title: 'Joined Channel',
      inviteLink: 'https://t.me/+abc123',
      joinedByInvite: false,
    });
  });

  it('uses the channel embedded in ChatInviteAlready when private peer lookup fails', async () => {
    const entity = new Api.Channel({
      id: '556' as any,
      title: 'Private joined channel',
      accessHash: '2' as any,
      broadcast: true,
      megagroup: false,
    } as unknown as any);
    const invite = new Api.ChatInviteAlready({ chat: entity });
    fakeClient.getEntity.mockRejectedValue(
      new Error('Could not find the input entity for PeerChannel'),
    );
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.CheckChatInvite) return invite;
      if (request instanceof Api.channels.GetFullChannel) {
        return { fullChat: { participantsCount: 17 } };
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.getPublicChannelInfo({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channelRef: 'https://t.me/+private_joined',
        inviteHash: 'private_joined',
      }),
    ).resolves.toMatchObject({
      telegramChatId: '556',
      title: 'Private joined channel',
      inviteLink: 'https://t.me/+private_joined',
    });
  });

  it('previews a private invite without joining the channel', async () => {
    const invite = new Api.ChatInvite({
      title: 'Private Preview',
      broadcast: true,
      channel: true,
      participantsCount: 33,
    } as unknown as any);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.CheckChatInvite) return invite;
      throw new Error('Unexpected invoke');
    });

    const result = await client.getPublicChannelInfo({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: 'https://t.me/+invite_hash',
      inviteHash: 'invite_hash',
    });

    expect(result).toMatchObject({
      kind: 'channel',
      telegramChatId: '',
      title: 'Private Preview',
      inviteLink: 'https://t.me/+invite_hash',
      joinedByInvite: false,
      participantsCount: 33,
      requiresJoinRequest: true,
    });
    expect(fakeClient.invoke).not.toHaveBeenCalledWith(
      expect.any(Api.messages.ImportChatInvite),
    );
  });

  it('maps invalid invite hash to a user-facing error', async () => {
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.CheckChatInvite) {
        const error = new Error('INVITE_HASH_INVALID');
        (error as Error & { errorMessage?: string }).errorMessage =
          'INVITE_HASH_INVALID';
        throw error;
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.getPublicChannelInfo({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channelRef: 'https://t.me/+broken',
        inviteHash: 'broken',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('resolves a unique exact title from dialogs', async () => {
    const entity = new Api.Channel({
      id: '901' as any,
      title: 'Смак Життя',
      accessHash: '1' as any,
      broadcast: true,
      megagroup: false,
    } as unknown as any);
    fakeClient.getDialogs.mockResolvedValue([{ title: 'Смак Життя', entity }]);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.contacts.Search) {
        return { chats: [], users: [] };
      }
      if (request instanceof Api.channels.GetFullChannel) {
        return { fullChat: { about: 'Dialog exact', participantsCount: 17 } };
      }
      throw new Error('Unexpected invoke');
    });

    const result = await client.findAccessibleChannelInfoByTitle({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      titleQuery: 'Смак Життя',
    });

    expect(result.telegramChatId).toBe('901');
    expect(result.title).toBe('Смак Життя');
  });

  it('resolves a unique exact title from public search', async () => {
    const entity = new Api.Channel({
      id: '902' as any,
      title: 'Смак Життя',
      accessHash: '1' as any,
      broadcast: true,
      megagroup: false,
      username: 'smak_zhyttia',
    } as unknown as any);
    fakeClient.getDialogs.mockResolvedValue([]);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.contacts.Search) {
        return { chats: [entity], users: [] };
      }
      if (request instanceof Api.channels.GetFullChannel) {
        return { fullChat: { about: 'Search exact', participantsCount: 21 } };
      }
      throw new Error('Unexpected invoke');
    });

    const result = await client.findAccessibleChannelInfoByTitle({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      titleQuery: 'Смак Життя',
    });

    expect(result.telegramChatId).toBe('902');
    expect(result.username).toBe('smak_zhyttia');
  });

  it('throws an ambiguity error on several exact title matches', async () => {
    const first = new Api.Channel({
      id: '903' as any,
      title: 'Смак Життя',
      accessHash: '1' as any,
      broadcast: true,
      megagroup: false,
    } as unknown as any);
    const second = new Api.Channel({
      id: '904' as any,
      title: 'Смак Життя',
      accessHash: '2' as any,
      broadcast: true,
      megagroup: false,
    } as unknown as any);
    fakeClient.getDialogs.mockResolvedValue([
      { entity: first },
      { entity: second },
    ]);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.contacts.Search) {
        return { chats: [], users: [] };
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.findAccessibleChannelInfoByTitle({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        titleQuery: 'Смак Життя',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('uses the canonical stored peer before scanning dialogs when the username is stale', async () => {
    const entity = new Api.Channel({
      id: '9901' as any,
      title: 'Private after rename',
      accessHash: '445566' as any,
      broadcast: true,
      megagroup: false,
      username: undefined,
    } as unknown as any);
    fakeClient.getDialogs.mockResolvedValue([
      { id: '9901' as any, title: 'Private after rename', entity },
    ]);
    fakeClient.getEntity.mockImplementation(async (ref: unknown) => {
      if (ref === '@old_public_name') {
        const error = new Error('USERNAME_NOT_OCCUPIED');
        (error as Error & { errorMessage?: string }).errorMessage =
          'USERNAME_NOT_OCCUPIED';
        throw error;
      }
      if (ref instanceof Api.InputPeerChannel) {
        return entity;
      }
      throw new Error(`Unexpected getEntity ref: ${String(ref)}`);
    });
    fakeClient.getInputEntity.mockResolvedValue(
      new Api.InputPeerChannel({
        channelId: '9901' as any,
        accessHash: '445566' as any,
      }),
    );
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.channels.GetFullChannel) {
        return {
          fullChat: { about: 'Still accessible', participantsCount: 19 },
        };
      }
      if (request instanceof Api.messages.GetAdminsWithInvites) {
        return { admins: [], users: [] };
      }
      throw new Error('Unexpected invoke');
    });

    const result = await client.getChannelHistorical({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channel: {
        username: 'old_public_name',
        telegramChatId: '9901',
        telegramAccessHash: '445566',
        inviteLink: null,
      },
      postLimit: 1,
    });

    expect(fakeClient.getDialogs).not.toHaveBeenCalled();
    expect(result.channel?.username).toBeNull();
    expect(result.channel?.telegramChatId).toBe('9901');
    expect(result.channel?.resolvedBy).toBe('stored-peer');
  });

  it('reports an invite timeout while preserving posts in a combined history read', async () => {
    const entity = new Api.Channel({ id: returnBigInt('123456'), title: 'Channel', photo: new Api.ChatPhotoEmpty(), date: 0 });
    jest.spyOn(client as never, 'resolveStoredChannel' as never)
      .mockResolvedValue({ entity, channel: { isCreator: true } } as never);
    jest.spyOn(client as never, 'getAllChannelInviteLinksInternal' as never)
      .mockRejectedValue(new Error('Telegram invite-link page timed out') as never);
    fakeClient.getMessages.mockResolvedValue([{ date: 1700000000, views: 7 }]);
    const result = await client.getChannelHistorical({
      apiId: '1', apiHash: 'hash', session: 'combined-timeout',
      channel: { telegramChatId: '123456' }, syncPosts: true, syncInviteLinks: true,
    });
    expect(result.inviteLinksUnavailable).toBe(true);
    expect(result.inviteLinkWarnings).toContain('INVITE_READ_TIMEOUT');
    expect(result.dailyStats).toEqual([expect.objectContaining({ viewsCount: 7 })]);
  });

  it('does not submit an invite request when a private invite is unresolved', async () => {
    const invite = new Api.ChatInvite({
      title: 'Duplicate title',
      broadcast: true,
      channel: true,
      participantsCount: 11,
    } as unknown as any);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.CheckChatInvite) return invite;
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.getPublicChannelInfo({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channelRef: 'https://t.me/+duplicate_hash',
        inviteHash: 'duplicate_hash',
      }),
    ).resolves.toMatchObject({
      title: 'Duplicate title',
      requiresJoinRequest: true,
    });
    expect(fakeClient.invoke).not.toHaveBeenCalledWith(
      expect.any(Api.messages.ImportChatInvite),
    );
  });

  it('returns suggestions for fuzzy title matches without auto-importing', async () => {
    const fuzzy = new Api.Channel({
      id: '905' as any,
      title: 'Смак життя та бізнес',
      accessHash: '1' as any,
      broadcast: true,
      megagroup: false,
      username: 'smak_biz',
    } as unknown as any);
    fakeClient.getDialogs.mockResolvedValue([{ entity: fuzzy }]);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.contacts.Search) {
        return { chats: [], users: [] };
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.findAccessibleChannelInfoByTitle({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        titleQuery: 'Смак',
      }),
    ).rejects.toThrow(/Possible matches: Смак життя та бізнес \(@smak_biz\)/);
  });

  it('explains that inaccessible private channels require an invite link', async () => {
    fakeClient.getDialogs.mockResolvedValue([]);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.contacts.Search) {
        return { chats: [], users: [] };
      }
      throw new Error('Unexpected invoke');
    });

    await expect(
      client.findAccessibleChannelInfoByTitle({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        titleQuery: 'Смак Життя',
      }),
    ).rejects.toThrow(
      /Private channels that are not accessible to the connected Telegram account require an invite link\./,
    );
  });

  it('loads invite links for self and another admin via GetAdminsWithInvites', async () => {
    const channel = new Api.Channel({
      id: '7001' as any,
      title: 'Invite Channel',
      accessHash: '9001' as any,
      broadcast: true,
      megagroup: false,
      username: 'invite_channel',
    } as unknown as any);
    const selfUser = new Api.User({
      id: '100' as any,
      accessHash: '1000' as any,
      firstName: 'Owner',
      username: 'owner_admin',
    });
    const otherAdmin = new Api.User({
      id: '200' as any,
      firstName: 'Sasha',
      username: 'sasha_admin',
    });
    const progress: string[] = [];

    fakeClient.getEntity.mockResolvedValue(channel);
    fakeClient.getMe.mockResolvedValue(selfUser);
    fakeClient.getInputEntity.mockResolvedValue(
      new Api.InputUser({
        userId: '200' as any,
        accessHash: '2000' as any,
      }),
    );
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.users.GetFullUser) {
        return { users: [selfUser] };
      }
      if (request instanceof Api.messages.GetAdminsWithInvites) {
        return {
          admins: [
            { adminId: '100', invitesCount: 11, revokedInvitesCount: 0 },
            { adminId: '200', invitesCount: 13, revokedInvitesCount: 0 },
          ],
          users: [selfUser, otherAdmin],
        };
      }
      if (request instanceof Api.messages.GetExportedChatInvites) {
        if (request.revoked) return { count: 0, invites: [], users: [] };
        const adminId =
          request.adminId instanceof Api.InputUserSelf
            ? '100'
            : String((request.adminId as any).userId);
        const offsetLink = String((request as any).offsetLink || '');
        if (adminId === '100') {
          return {
            invites:
              offsetLink === ''
                ? Array.from({ length: 11 }, (_, index) => ({
                    link: `https://t.me/+owner_${index + 1}`,
                    date: index + 1,
                    adminId: '100',
                    usage: index,
                    requested: 0,
                    revoked: false,
                  }))
                : [],
            users: [selfUser],
          };
        }
        return {
          invites:
            offsetLink === ''
              ? Array.from({ length: 13 }, (_, index) => ({
                  link: `https://t.me/+sasha_${index + 1}`,
                  date: index + 1,
                  adminId: '200',
                  usage: index + 10,
                  requested: index === 0 ? 2 : 0,
                  revoked: false,
                }))
              : [],
          users: [otherAdmin],
        };
      }
      throw new Error(
        `Unexpected invoke: ${String((request as any)?.className || request)}`,
      );
    });

    const result = await client.getAllChannelInviteLinks({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: '@invite_channel',
      onProgress: (item) => {
        progress.push(
          `${item.phase}:${item.stageCurrent ?? 'x'}/${item.stageTotal ?? 'x'}`,
        );
      },
    });

    expect(result.scope).toBe('ALL_ADMINS');
    expect(result.expectedTotalLinks).toBe(24);
    expect(result.links).toHaveLength(24);
    expect(
      fakeClient.invoke.mock.calls.filter(
        ([request]) => request instanceof Api.messages.GetExportedChatInvites,
      ),
    ).toHaveLength(4);
    expect(
      result.links.find((link) => link.url.endsWith('sasha_1')),
    ).toMatchObject({
      telegramCreatorUserId: '200',
      creatorUsername: 'sasha_admin',
      requested: 2,
    });
    expect(progress).toContain('discovering_invite_admins:x/x');
    expect(progress).toContain('loading_invite_links:0/24');
    expect(progress).toContain('loading_invite_links:24/24');
  });

  it('reads requested counts from wrapped exported invite responses', async () => {
    const channel = new Api.Channel({
      id: '7002' as any,
      title: 'Wrapped Invite Channel',
      accessHash: '9002' as any,
      broadcast: true,
      megagroup: false,
      username: 'wrapped_invite_channel',
    } as unknown as any);
    const selfUser = new Api.User({
      id: '100' as any,
      accessHash: '1000' as any,
      firstName: 'Owner',
      username: 'owner_admin',
    });

    fakeClient.getEntity.mockResolvedValue(channel);
    fakeClient.getMe.mockResolvedValue(selfUser);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.users.GetFullUser) {
        return { users: [selfUser] };
      }
      if (request instanceof Api.messages.GetAdminsWithInvites) {
        return {
          admins: [{ adminId: '100', invitesCount: 2, revokedInvitesCount: 0 }],
          users: [selfUser],
        };
      }
      if (request instanceof Api.messages.GetExportedChatInvites) {
        const offsetLink = String((request as any).offsetLink || '');
        if (offsetLink) {
          return { invites: [], users: [selfUser] };
        }
        return {
          invites: [
            new Api.messages.ExportedChatInvite({
              invite: new Api.ChatInviteExported({
                link: 'https://t.me/+wrapped_1',
                date: 1,
                adminId: '100' as any,
                usage: 0,
                requested: 14,
                requestNeeded: true,
                revoked: false,
              }),
              users: [selfUser],
            }),
            new Api.messages.ExportedChatInviteReplaced({
              invite: new Api.ChatInviteExported({
                link: 'https://t.me/+wrapped_old',
                date: 2,
                adminId: '100' as any,
                usage: 0,
                requested: 1,
                requestNeeded: true,
                revoked: true,
              }),
              newInvite: new Api.ChatInviteExported({
                link: 'https://t.me/+wrapped_2',
                date: 3,
                adminId: '100' as any,
                usage: 0,
                requested: 9,
                requestNeeded: true,
                revoked: false,
              }),
              users: [selfUser],
            }),
          ],
          users: [selfUser],
        };
      }
      throw new Error(
        `Unexpected invoke: ${String((request as any)?.className || request)}`,
      );
    });

    const result = await client.getAllChannelInviteLinks({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: '@wrapped_invite_channel',
    });

    expect(result.links).toEqual([
      expect.objectContaining({
        url: 'https://t.me/+wrapped_1',
        requested: 14,
        requestNeeded: true,
      }),
      expect.objectContaining({
        url: 'https://t.me/+wrapped_2',
        requested: 9,
        requestNeeded: true,
      }),
    ]);
  });

  it('falls back to channel admin directory when invite admins payload lacks resolvable access data', async () => {
    const channel = new Api.Channel({
      id: '7003' as any,
      title: 'Invite Channel',
      accessHash: '9003' as any,
      broadcast: true,
      megagroup: false,
      username: 'invite_channel_3',
    } as unknown as any);
    const selfUser = new Api.User({
      id: '100' as any,
      accessHash: '1000' as any,
      firstName: 'Owner',
      username: 'owner_admin',
    });
    const incompleteAdmin = new Api.User({
      id: '200' as any,
      firstName: 'Sasha',
      username: 'sasha_admin',
    });
    const adminFromDirectory = new Api.User({
      id: '200' as any,
      accessHash: '2000' as any,
      firstName: 'Sasha',
      username: 'sasha_admin',
    });

    fakeClient.getEntity.mockResolvedValue(channel);
    fakeClient.getMe.mockResolvedValue(selfUser);
    fakeClient.getInputEntity.mockImplementation(async (candidate: unknown) => {
      if (
        (candidate instanceof Api.User && String(candidate.id) === '200') ||
        candidate === '@sasha_admin' ||
        candidate instanceof Api.PeerUser
      ) {
        const error = new Error('ADMIN_ID_INVALID');
        (error as Error & { errorMessage?: string }).errorMessage =
          'ADMIN_ID_INVALID';
        throw error;
      }
      return new Api.InputUser({
        userId: '100' as any,
        accessHash: '1000' as any,
      });
    });
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.users.GetFullUser) {
        return { users: [selfUser] };
      }
      if (request instanceof Api.messages.GetAdminsWithInvites) {
        return {
          admins: [
            { adminId: '100', invitesCount: 1, revokedInvitesCount: 0 },
            { adminId: '200', invitesCount: 1, revokedInvitesCount: 0 },
          ],
          users: [selfUser, incompleteAdmin],
        };
      }
      if (request instanceof Api.channels.GetParticipants) {
        return {
          participants: [
            new Api.ChannelParticipantCreator({
              userId: '100' as any,
              adminRights: new Api.ChatAdminRights({}),
            }),
            new Api.ChannelParticipantAdmin({
              userId: '200' as any,
              promotedBy: '100' as any,
              date: 1,
              adminRights: new Api.ChatAdminRights({}),
            }),
          ],
          users: [selfUser, adminFromDirectory],
        };
      }
      if (request instanceof Api.messages.GetExportedChatInvites) {
        if (request.revoked) return { count: 0, invites: [], users: [] };
        const adminId =
          request.adminId instanceof Api.InputUserSelf
            ? '100'
            : String((request.adminId as any).userId);
        if (adminId === '100') {
          return {
            invites: [
              {
                link: 'https://t.me/+owner_full',
                date: 1,
                adminId: '100',
                usage: 1,
                requested: 0,
                revoked: false,
              },
            ],
            users: [selfUser],
          };
        }
        return {
          invites: [
            {
              link: 'https://t.me/+sasha_full',
              date: 2,
              adminId: '200',
              usage: 2,
              requested: 1,
              revoked: false,
            },
          ],
          users: [adminFromDirectory],
        };
      }
      throw new Error('Unexpected invoke');
    });

    const result = await client.getAllChannelInviteLinks({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: '@invite_channel_3',
    });

    expect(result.scope).toBe('ALL_ADMINS');
    expect(result.links).toHaveLength(2);
    expect(
      result.links.find((link) => link.url.endsWith('sasha_full')),
    ).toMatchObject({
      telegramCreatorUserId: '200',
      creatorUsername: 'sasha_admin',
      requested: 1,
    });
    expect(result.warnings).toEqual([]);
  });

  it('builds InputUser directly from a GramJS Integer accessHash without getInputEntity fallback', async () => {
    const adminUser = new Api.User({
      id: returnBigInt('821695725'),
      accessHash: returnBigInt('9876543210987654321'),
      firstName: 'Sasha',
      username: 'sasha_admin',
    });

    const inputUser = await (client as any).resolveInviteAdminInputUser({
      client: fakeClient,
      user: adminUser,
      selfUserId: '100',
    });

    expect(inputUser).toBeInstanceOf(Api.InputUser);
    expect(inputUser.userId?.constructor?.name).toBe('Integer');
    expect(inputUser.accessHash?.constructor?.name).toBe('Integer');
    expect(fakeClient.getInputEntity).not.toHaveBeenCalled();
  });

  it('keeps the fuller admin user when GetParticipants returns a min snapshot without access hash', async () => {
    const channel = new Api.Channel({
      id: '7004' as any,
      title: 'Invite Channel',
      accessHash: '9004' as any,
      broadcast: true,
      megagroup: false,
      username: 'invite_channel_4',
    } as unknown as any);
    const selfUser = new Api.User({
      id: '100' as any,
      accessHash: '1000' as any,
      firstName: 'Owner',
      username: 'owner_admin',
      self: true,
    });
    const adminFromInvites = new Api.User({
      id: returnBigInt('821695725'),
      accessHash: returnBigInt('9876543210987654321'),
      firstName: 'Sasha',
      username: 'sasha_admin',
    });
    const minAdminFromDirectory = new Api.User({
      id: returnBigInt('821695725'),
      min: true,
      firstName: 'Sasha',
      username: 'sasha_admin',
    });

    fakeClient.getEntity.mockResolvedValue(channel);
    fakeClient.getMe.mockResolvedValue(selfUser);
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.users.GetFullUser) {
        return { users: [selfUser] };
      }
      if (request instanceof Api.messages.GetAdminsWithInvites) {
        return {
          admins: [
            { adminId: '821695725', invitesCount: 1, revokedInvitesCount: 0 },
          ],
          users: [adminFromInvites],
        };
      }
      if (request instanceof Api.channels.GetParticipants) {
        return {
          participants: [
            new Api.ChannelParticipantAdmin({
              userId: '821695725' as any,
              promotedBy: '100' as any,
              date: 1,
              adminRights: new Api.ChatAdminRights({}),
            }),
          ],
          users: [minAdminFromDirectory],
        };
      }
      if (request instanceof Api.messages.GetExportedChatInvites) {
        if (request.revoked) return { count: 0, invites: [], users: [] };
        expect(request.adminId).toBeInstanceOf(Api.InputUser);
        expect(
          (request.adminId as Api.InputUser).accessHash?.constructor?.name,
        ).toBe('Integer');
        return {
          invites: [
            {
              link: 'https://t.me/+sasha_integer',
              date: 1,
              adminId: '821695725',
              usage: 5,
              requested: 0,
              revoked: false,
            },
          ],
          users: [adminFromInvites],
        };
      }
      throw new Error('Unexpected invoke');
    });

    const result = await client.getAllChannelInviteLinks({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: '@invite_channel_4',
    });

    expect(result.scope).toBe('ALL_ADMINS');
    expect(result.links).toEqual([
      expect.objectContaining({
        url: 'https://t.me/+sasha_integer',
        telegramCreatorUserId: '821695725',
        creatorUsername: 'sasha_admin',
      }),
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('falls back to loading invite links across all admins when a specific admin cannot be resolved', async () => {
    const channel = new Api.Channel({
      id: '7002' as any,
      title: 'Invite Channel',
      accessHash: '9002' as any,
      broadcast: true,
      megagroup: false,
      username: 'invite_channel_2',
    } as unknown as any);
    const selfUser = new Api.User({
      id: '100' as any,
      accessHash: '1000' as any,
      firstName: 'Owner',
      username: 'owner_admin',
    });
    const otherAdmin = new Api.User({
      id: '200' as any,
      firstName: 'Sasha',
      username: 'sasha_admin',
    });

    fakeClient.getEntity.mockResolvedValue(channel);
    fakeClient.getMe.mockResolvedValue(selfUser);
    fakeClient.getInputEntity.mockImplementation(async (candidate: unknown) => {
      if (
        (candidate instanceof Api.User && String(candidate.id) === '200') ||
        candidate === '@sasha_admin' ||
        candidate instanceof Api.PeerUser
      ) {
        const error = new Error('ADMIN_ID_INVALID');
        (error as Error & { errorMessage?: string }).errorMessage =
          'ADMIN_ID_INVALID';
        throw error;
      }
      return new Api.InputUser({
        userId: '100' as any,
        accessHash: '1000' as any,
      });
    });
    fakeClient.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.users.GetFullUser) {
        return { users: [selfUser] };
      }
      if (request instanceof Api.messages.GetAdminsWithInvites) {
        return {
          admins: [
            { adminId: '100', invitesCount: 2, revokedInvitesCount: 0 },
            { adminId: '200', invitesCount: 1, revokedInvitesCount: 0 },
          ],
          users: [selfUser, otherAdmin],
        };
      }
      if (request instanceof Api.channels.GetParticipants) {
        return {
          participants: [],
          users: [selfUser, otherAdmin],
        };
      }
      if (request instanceof Api.messages.GetExportedChatInvites) {
        if (request.revoked) return { count: 0, invites: [], users: [] };
        if (request.adminId instanceof Api.InputUserEmpty) {
          return {
            invites: [
              {
                link: 'https://t.me/+owner_partial',
                date: 1,
                adminId: '100',
                usage: 3,
                requested: 0,
                revoked: false,
              },
              {
                link: 'https://t.me/+owner_partial_2',
                date: 2,
                adminId: '100',
                usage: 4,
                requested: 0,
                revoked: false,
              },
              {
                link: 'https://t.me/+sasha_global',
                date: 3,
                adminId: '200',
                usage: 7,
                requested: 1,
                revoked: false,
              },
            ],
            users: [selfUser, otherAdmin],
          };
        }
        return {
          invites: [
            {
              link: 'https://t.me/+owner_partial',
              date: 1,
              adminId: '100',
              usage: 3,
              requested: 0,
              revoked: false,
            },
            {
              link: 'https://t.me/+owner_partial_2',
              date: 2,
              adminId: '100',
              usage: 4,
              requested: 0,
              revoked: false,
            },
          ],
          users: [selfUser],
        };
      }
      throw new Error('Unexpected invoke');
    });

    const result = await client.getAllChannelInviteLinks({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: '@invite_channel_2',
    });

    expect(result.scope).toBe('ALL_ADMINS');
    expect(result.expectedTotalLinks).toBe(3);
    expect(result.links).toHaveLength(3);
    expect(
      result.links.find((link) => link.url.endsWith('sasha_global')),
    ).toMatchObject({
      telegramCreatorUserId: '200',
      creatorUsername: 'sasha_admin',
      requested: 1,
    });
    expect(result.warnings).toEqual([]);
  });
});

describe('TelegramMtprotoClient QR connection cancellation', () => {
  it('closes again if an aborted connect revives its transport', async () => {
    const abort = new AbortController();
    const connect = jest
      .spyOn(TelegramClient.prototype, 'connect')
      .mockImplementation(async () => {
        abort.abort();
        return true;
      });
    const destroy = jest
      .spyOn(TelegramClient.prototype, 'destroy')
      .mockResolvedValue(undefined);

    try {
      await expect(
        new TelegramMtprotoClient().loginWithQr(
          '1',
          'hash',
          abort.signal,
          jest.fn(),
        ),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(destroy).toHaveBeenCalledTimes(2);
    } finally {
      connect.mockRestore();
      destroy.mockRestore();
    }
  });
});

describe('TelegramMtprotoClient media batches', () => {
  it('rejects a failed message batch when partial results are not allowed', async () => {
    const service = new TelegramMtprotoClient();
    jest.spyOn(service as any, 'createClient').mockResolvedValue({
      getEntity: jest.fn().mockResolvedValue({}),
      getMessages: jest.fn().mockRejectedValue(new Error('network error')),
    });
    jest.spyOn(service as any, 'closeClient').mockResolvedValue(undefined);
    await expect(
      service.downloadChannelMessagesMedia({
        apiId: '1',
        apiHash: 'hash',
        session: 'batch-error',
        channelRef: '@channel',
        messageIds: ['1'],
      }),
    ).rejects.toThrow('network error');
  });
  it('rejects a partial scheduled album so the complete album can be retried', async () => {
    jest.useFakeTimers();
    try {
      const service = new TelegramMtprotoClient();
      const telegram = {
        getEntity: jest.fn().mockResolvedValue({}),
        invoke: jest.fn().mockResolvedValue({
          messages: [1, 2].map((id) => ({
            id,
            media: { className: 'MessageMediaPhoto' },
          })),
        }),
        downloadMedia: jest.fn((message: { id: number }) =>
          message.id === 1
            ? Promise.resolve(Buffer.from('first'))
            : new Promise(() => {}),
        ),
      };
      jest.spyOn(service as any, 'createClient').mockResolvedValue(telegram);
      jest.spyOn(service as any, 'closeClient').mockResolvedValue(undefined);
      const result = expect(
        service.downloadChannelMessagesMedia({
          apiId: '1',
          apiHash: 'hash',
          session: 'scheduled-partial',
          channelRef: '@channel',
          messageIds: ['1', '2'],
          scheduled: true,
        }),
      ).rejects.toThrow('timed out');
      await jest.advanceTimersByTimeAsync(120_000);
      await result;
    } finally {
      jest.useRealTimers();
    }
  });
  it('allows media reads for the same account to run concurrently', async () => {
    jest.useFakeTimers();
    try {
      const service = new TelegramMtprotoClient();
      let finish!: (messages: unknown[]) => void;
      const telegram = {
        getEntity: jest.fn().mockResolvedValue({}),
        getMessages: jest
          .fn()
          .mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                finish = resolve;
              }),
          )
          .mockResolvedValueOnce([]),
      };
      jest.spyOn(service as any, 'createClient').mockResolvedValue(telegram);
      jest.spyOn(service as any, 'closeClient').mockResolvedValue(undefined);
      const input = {
        apiId: '1',
        apiHash: 'hash',
        session: 'queued-media-test',
        channelRef: '@channel',
        messageIds: ['1'],
      };
      const first = service.downloadChannelMessagesMedia(input);
      await jest.advanceTimersByTimeAsync(1);
      const second = service.downloadChannelMessagesMedia(input);
      await jest.advanceTimersByTimeAsync(1_000);
      expect(telegram.getMessages).toHaveBeenCalledTimes(2);
      finish([]);
      await jest.advanceTimersByTimeAsync(200);
      expect(await first).toEqual([]);
      expect(await second).toEqual([]);
      expect(telegram.getMessages).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('returns already downloaded media when the overall deadline expires', async () => {
    jest.useFakeTimers();
    try {
      const service = new TelegramMtprotoClient();
      const telegram = {
        getEntity: jest.fn().mockResolvedValue({}),
        getMessages: jest.fn().mockResolvedValue(
          [1, 2, 3, 4].map((id) => ({
            id,
            media: { className: 'MessageMediaPhoto' },
          })),
        ),
        downloadMedia: jest.fn((message: { id: number }) =>
          message.id === 1
            ? Promise.resolve(Buffer.from('first'))
            : new Promise(() => {}),
        ),
      };
      jest.spyOn(service as any, 'createClient').mockResolvedValue(telegram);
      jest.spyOn(service as any, 'closeClient').mockResolvedValue(undefined);
      const result = service.downloadChannelMessagesMedia({
        apiId: '1',
        apiHash: 'hash',
        session: 'partial-overall-timeout',
        allowPartial: true,
        channelRef: '@channel',
        messageIds: ['1', '2', '3', '4'],
      });
      await jest.advanceTimersByTimeAsync(180_000);
      expect(await result).toEqual([
        {
          messageId: '1',
          buffer: Buffer.from('first'),
          mimeType: 'image/jpeg',
        },
      ]);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('releases the media reader when message lookup never finishes', async () => {
    jest.useFakeTimers();
    try {
      const service = new TelegramMtprotoClient();
      const telegram = {
        getEntity: jest.fn().mockResolvedValue({}),
        getMessages: jest.fn(() => new Promise(() => {})),
      };
      jest.spyOn(service as any, 'createClient').mockResolvedValue(telegram);
      const close = jest
        .spyOn(service as any, 'closeClient')
        .mockResolvedValue(undefined);
      const result = service.downloadChannelMessagesMedia({
        apiId: '1',
        apiHash: 'hash',
        session: 'lookup-timeout-test',
        allowPartial: true,
        channelRef: '@channel',
        messageIds: ['1'],
      });
      await jest.advanceTimersByTimeAsync(180_000);
      expect(await result).toEqual([]);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('skips a stalled media download and keeps the next image', async () => {
    jest.useFakeTimers();
    try {
      const service = new TelegramMtprotoClient();
      const telegram = {
        getEntity: jest.fn().mockResolvedValue({}),
        getMessages: jest.fn().mockResolvedValue([
          { id: 1, media: { className: 'MessageMediaPhoto' } },
          { id: 2, media: { className: 'MessageMediaPhoto' } },
        ]),
        downloadMedia: jest.fn((message: { id: number }) =>
          message.id === 1
            ? new Promise(() => {})
            : Promise.resolve(Buffer.from('image')),
        ),
      };
      jest.spyOn(service as any, 'createClient').mockResolvedValue(telegram);
      const close = jest
        .spyOn(service as any, 'closeClient')
        .mockResolvedValue(undefined);
      const result = service.downloadChannelMessagesMedia({
        apiId: '1',
        apiHash: 'hash',
        session: 'media-timeout-test',
        allowPartial: true,
        channelRef: '@channel',
        messageIds: ['1', '2'],
      });
      await jest.advanceTimersByTimeAsync(125_000);
      expect(await result).toEqual([
        {
          messageId: '2',
          buffer: Buffer.from('image'),
          mimeType: 'image/jpeg',
        },
      ]);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
  it('uses bounded chunks and isolates an unavailable image', async () => {
    const service = new TelegramMtprotoClient();
    const ids = Array.from({ length: 26 }, (_, index) => String(index + 1));
    const telegram = {
      getEntity: jest.fn().mockResolvedValue({ id: 'channel' }),
      getMessages: jest.fn(
        async (_entity: unknown, params: { ids: number[] }) =>
          params.ids.map((id) => ({
            id,
            media: { className: 'MessageMediaPhoto' },
          })),
      ),
      downloadMedia: jest.fn(async (message: { id: number }) => {
        if (message.id === 2) throw new Error('media unavailable');
        return Buffer.from(`image-${message.id}`);
      }),
    };
    jest.spyOn(service as any, 'createClient').mockResolvedValue(telegram);
    const close = jest
      .spyOn(service as any, 'closeClient')
      .mockResolvedValue(undefined);

    const result = await service.downloadChannelMessagesMedia({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: '@channel',
      messageIds: ids,
      allowPartial: true,
    });

    expect(telegram.getMessages).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(25);
    expect(result.some((item) => item.messageId === '2')).toBe(false);
    expect(result.some((item) => item.messageId === '26')).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('rejects a media batch above the validated memory bound', async () => {
    const service = new TelegramMtprotoClient();

    await expect(
      service.downloadChannelMessagesMedia({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channelRef: '@channel',
        messageIds: Array.from({ length: 101 }, (_, index) =>
          String(index + 1),
        ),
      }),
    ).rejects.toThrow('Telegram media batch limit is 100 messages.');
  });
});

describe('TelegramMtprotoClient scheduled-message lookup', () => {
  it('keeps scheduled messages even when Telegram omits their date field', async () => {
    const service = new TelegramMtprotoClient();
    const telegram = {
      invoke: jest.fn().mockResolvedValue({
        messages: [{ id: 4557, message: 'scheduled post', date: undefined }],
      }),
      getInputEntity: jest
        .fn()
        .mockResolvedValue({ className: 'InputPeerChannel' }),
    };
    jest.spyOn(service as any, 'createClient').mockResolvedValue(telegram);
    const close = jest
      .spyOn(service as any, 'closeClient')
      .mockResolvedValue(undefined);

    const result = await service.getScheduledMessagesByIds({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channelRef: '@channel',
      messageIds: ['4557'],
    });

    expect(result).toEqual([
      expect.objectContaining({
        id: '4557',
        text: 'scheduled post',
        date: null,
        isScheduled: true,
      }),
    ]);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

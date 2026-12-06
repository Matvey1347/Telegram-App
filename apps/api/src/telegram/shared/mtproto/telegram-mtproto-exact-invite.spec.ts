import { BadRequestException } from '@nestjs/common';
import { Api, type TelegramClient } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from './telegram-mtproto.client';
import { PrivateInvitePreDispatchSessionRevoked } from './telegram-mtproto-exact-invite';

describe('Telegram private invite transport', () => {
  const credentials = {
    apiId: '1',
    apiHash: 'fixture',
    session: 'fixture',
    expectedTelegramUserId: '540917',
    inviteHash: 'privateFixture',
  };
  const user = new Api.User({
    id: returnBigInt(credentials.expectedTelegramUserId),
    self: true,
  });
  const channel = new Api.Channel({
    id: returnBigInt('7654321'),
    date: 0,
    title: 'Private fixture',
    photo: new Api.ChatPhotoEmpty(),
    broadcast: true,
    creator: true,
  });
  const preview = new Api.ChatInvite({
    title: channel.title,
    photo: new Api.PhotoEmpty({ id: returnBigInt(1) }),
    participantsCount: 0,
    color: 0,
    channel: true,
    broadcast: true,
    requestNeeded: true,
  });

  function fixture() {
    const client = new TelegramMtprotoClient();
    const send = jest.fn<Promise<unknown>, [Api.AnyRequest]>();
    const invoke = jest
      .fn<Promise<unknown>, [Api.AnyRequest]>()
      .mockResolvedValue({ fullChat: {} });
    const start = jest.fn<Promise<void>, [string]>().mockResolvedValue();
    const observeMembership = jest
      .fn<Promise<void>, [string, string]>()
      .mockResolvedValue();
    const recordUnconfirmed = jest
      .fn<Promise<void>, ['UNKNOWN' | 'PENDING_APPROVAL' | 'REJECTED']>()
      .mockResolvedValue();
    jest.spyOn(client, 'createClient').mockResolvedValue({
      _sender: { send },
      invoke,
    } as unknown as TelegramClient);
    jest.spyOn(client, 'closeClient').mockResolvedValue();
    send.mockResolvedValueOnce([user]);
    const hooks = { start, observeMembership, recordUnconfirmed };
    return {
      send,
      invoke,
      hooks,
      run: (expectedTelegramUserId = credentials.expectedTelegramUserId) =>
        client.importPrivateChannelInvite(
          { ...credentials, expectedTelegramUserId },
          hooks,
        ),
    };
  }

  it('journals before one logical join and confirms only the exact invite chat', async () => {
    const { send, invoke, hooks, run } = fixture();
    send
      .mockResolvedValueOnce(preview)
      .mockImplementationOnce(() => {
        expect(hooks.start).toHaveBeenCalledWith(
          credentials.expectedTelegramUserId,
        );
        return Promise.resolve({ chats: [{ id: 'unrelated' }] });
      })
      .mockResolvedValueOnce(new Api.ChatInviteAlready({ chat: channel }));
    await expect(run()).resolves.toMatchObject({
      telegramChatId: channel.id.toString(),
      title: channel.title,
      joinedByInvite: true,
    });
    expect(hooks.observeMembership).toHaveBeenCalledWith(
      credentials.expectedTelegramUserId,
      channel.id.toString(),
    );
    expect(send.mock.calls.map(([rpc]) => rpc.className)).toEqual([
      'users.GetUsers',
      'messages.CheckChatInvite',
      'messages.ImportChatInvite',
      'messages.CheckChatInvite',
    ]);
    expect(invoke.mock.calls.map(([rpc]) => rpc.className)).not.toContain(
      'messages.ImportChatInvite',
    );
  });

  it('reconciles an already-joined invite without opening a new claim', async () => {
    const { send, invoke, hooks, run } = fixture();
    send.mockResolvedValueOnce(new Api.ChatInviteAlready({ chat: channel }));
    invoke.mockRejectedValueOnce(new Error('FLOOD_WAIT_42'));
    await expect(run()).resolves.toMatchObject({
      telegramChatId: channel.id.toString(),
      joinedByInvite: false,
    });
    expect(hooks.observeMembership).toHaveBeenCalledTimes(1);
    expect(hooks.start).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('distinguishes a revoked session before dispatch from an error after the join starts', async () => {
    const revoked = fixture();
    revoked.send
      .mockReset()
      .mockRejectedValueOnce(new Error('AUTH_KEY_UNREGISTERED'));
    await expect(revoked.run()).rejects.toBeInstanceOf(
      PrivateInvitePreDispatchSessionRevoked,
    );
    expect(revoked.hooks.start).not.toHaveBeenCalled();
    const uncertain = fixture();
    uncertain.send
      .mockResolvedValueOnce(preview)
      .mockRejectedValueOnce(new Error('AUTH_KEY_UNREGISTERED'));
    await expect(uncertain.run()).rejects.toMatchObject({
      response: { code: 'TELEGRAM_PRIVATE_INVITE_OUTCOME_UNKNOWN' },
    });
    expect(uncertain.hooks.recordUnconfirmed).toHaveBeenCalledWith('UNKNOWN');
  });

  it.each([
    [
      'INVITE_REQUEST_SENT',
      'PENDING_APPROVAL',
      'TELEGRAM_PRIVATE_INVITE_PENDING_APPROVAL',
    ],
    ['RPC_CALL_FAIL', 'UNKNOWN', 'TELEGRAM_PRIVATE_INVITE_OUTCOME_UNKNOWN'],
  ] as const)(
    'records %s without another join or false confirmation',
    async (error, phase, code) => {
      const { send, hooks, run } = fixture();
      send
        .mockResolvedValueOnce(preview)
        .mockRejectedValueOnce(new Error(error));
      await expect(run()).rejects.toMatchObject({ response: { code } });
      expect(hooks.recordUnconfirmed).toHaveBeenCalledWith(phase);
      expect(hooks.observeMembership).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledTimes(3);
    },
  );

  it('preserves an unknown result if the post-join response is still a preview', async () => {
    const { send, hooks, run } = fixture();
    send
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(preview);
    await expect(run()).rejects.toMatchObject({
      response: { code: 'TELEGRAM_PRIVATE_INVITE_OUTCOME_UNKNOWN' },
    });
    expect(hooks.recordUnconfirmed).toHaveBeenCalledWith('UNKNOWN');
    expect(hooks.observeMembership).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('records an explicit invalid rejection and admits no mutation under a changed identity', async () => {
    const rejected = fixture();
    rejected.send
      .mockResolvedValueOnce(preview)
      .mockRejectedValueOnce(new Error('INVITE_HASH_INVALID'));
    await expect(rejected.run()).rejects.toBeInstanceOf(BadRequestException);
    expect(rejected.hooks.recordUnconfirmed).toHaveBeenCalledWith('REJECTED');

    const changed = fixture();
    await expect(changed.run('999')).rejects.toMatchObject({
      response: { code: 'TELEGRAM_PRIVATE_INVITE_ACCOUNT_CHANGED' },
    });
    expect(changed.send).toHaveBeenCalledTimes(1);
    expect(changed.hooks.start).not.toHaveBeenCalled();
  });

  it('does not send if PostgreSQL has not confirmed the claim', async () => {
    const { send, hooks, run } = fixture();
    send.mockResolvedValueOnce(preview);
    const lostCommit = new Error('admission response lost');
    hooks.start.mockRejectedValueOnce(lostCommit);
    await expect(run()).rejects.toBe(lostCommit);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

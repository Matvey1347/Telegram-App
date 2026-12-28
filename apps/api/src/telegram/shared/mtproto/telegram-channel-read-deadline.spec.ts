import { TelegramMtprotoClient } from './telegram-mtproto.client';
import { Api } from 'telegram';

describe('channel info read deadline', () => {
  it('times out when an already joined invite peer lookup stalls', async () => {
    jest.useFakeTimers();
    const adapter = new TelegramMtprotoClient();
    const fakeClient = {
      invoke: jest
        .fn()
        .mockResolvedValue(new Api.ChatInviteAlready({ chat: {} as never })),
      getEntity: jest
        .fn()
        .mockImplementation(() => new Promise(() => undefined)),
    };
    jest.spyOn(adapter, 'createClient').mockResolvedValue(fakeClient as never);
    const close = jest.spyOn(adapter, 'closeClient').mockResolvedValue();
    try {
      let outcome = 'pending';
      const read = adapter.getPublicChannelInfo({
        apiId: '1',
        apiHash: 'fixture',
        session: 'fixture',
        inviteHash: 'fixture',
      }).then(
        () => { outcome = 'resolved'; },
        () => { outcome = 'rejected'; },
      );
      await jest.advanceTimersByTimeAsync(30_001);
      expect(outcome).toBe('rejected');
      await read;
      expect(close).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
  it('closes a stalled metadata reader so it cannot retain the publishing account indefinitely', async () => {
    jest.useFakeTimers();
    const adapter = new TelegramMtprotoClient();
    const fakeClient = {} as never;
    jest.spyOn(adapter, 'createClient').mockResolvedValue(fakeClient);
    const close = jest.spyOn(adapter, 'closeClient').mockResolvedValue();
    jest
      .spyOn(adapter, 'resolveStoredChannel')
      .mockImplementation(() => new Promise(() => undefined));
    try {
      const read = adapter.getPublicChannelInfo({
        apiId: '1',
        apiHash: 'fixture',
        session: 'fixture',
        channel: { telegramChatId: '123' },
      });
      const rejected = expect(read).rejects.toThrow(/timed out/);
      await jest.advanceTimersByTimeAsync(30_001);
      await rejected;
      expect(close).toHaveBeenCalledWith(fakeClient);
    } finally {
      jest.useRealTimers();
    }
  });
});

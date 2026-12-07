import { TelegramMtprotoClient } from '../mtproto/telegram-mtproto.client';
import { TelegramMtprotoSessionPool } from '../mtproto/telegram-mtproto-session-pool';
import { TelegramInviteLinkCreatorService } from './telegram-invite-link-creator.service';

describe('Durable invite export transport', () => {
  it('releases a stalled preparation borrower without closing the shared transport', async () => {
    const mtproto = new TelegramMtprotoClient();
    const physical = { invoke: jest.fn(), getMe: jest.fn(async () => ({ id: '43122' })) };
    const destroy = jest.fn(async () => undefined);
    const pool = new TelegramMtprotoSessionPool<typeof physical>(destroy);
    const open = async () => physical;
    const publication = await pool.acquire('session', 'actor', open);
    jest.spyOn(mtproto, 'createClient').mockImplementation(
      ((_params: unknown, signal: AbortSignal) => pool.acquire('session', 'actor', open, signal)) as never,
    );
    jest.spyOn(mtproto, 'closeClient').mockImplementation((async (borrower: typeof physical) => {
      await pool.close(borrower);
    }) as never);
    let start!: () => void;
    const started = new Promise<void>((resolve) => { start = resolve; });
    jest.spyOn(mtproto, 'resolveStoredChannel').mockImplementation(() => {
      start();
      return new Promise(() => undefined);
    });
    const controller = new AbortController();
    const beforeExport = jest.fn(async () => undefined);
    const creator = new TelegramInviteLinkCreatorService(mtproto);
    void creator.create({
      apiId: '123', apiHash: 'fixture', session: 'fixture',
      channel: { telegramChatId: '-1001234567890' },
      title: 'Integration link', requestNeeded: false,
      durable: {
        telegramChatId: '-1001234567890', telegramUserId: '43122',
        signal: controller.signal, beforeExport, onExported: async () => undefined,
      },
    });
    await started;
    controller.abort();
    expect(destroy).not.toHaveBeenCalled();
    await expect(publication.getMe()).resolves.toEqual({ id: '43122' });
    await pool.close(publication);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(beforeExport).not.toHaveBeenCalled();
    expect(physical.invoke).not.toHaveBeenCalled();
  });

  it.each([false, true])('records a late ACK with a publication borrower present: %s', async (withPublication) => {
    jest.useFakeTimers();
    const mtproto = new TelegramMtprotoClient();
    const creator = new TelegramInviteLinkCreatorService(mtproto);
    let acceptInvite!: (invite: unknown) => void;
    const response = new Promise((resolve) => { acceptInvite = resolve; });
    const physical = {
      getMe: jest.fn(async () => ({ id: '43122' })),
      _sender: { isConnected: () => true, send: jest.fn(() => response) },
    };
    const destroy = jest.fn(async () => undefined);
    const pool = new TelegramMtprotoSessionPool<typeof physical>(destroy);
    const open = async () => physical;
    const sibling = withPublication ? await pool.acquire('session', 'actor', open) : undefined;
    jest.spyOn(mtproto, 'createClient').mockImplementation(
      ((_params: unknown, signal: AbortSignal) => pool.acquire('session', 'actor', open, signal)) as never,
    );
    jest.spyOn(mtproto, 'closeClient').mockImplementation((async (borrower: typeof physical) => {
      await pool.close(borrower);
    }) as never);
    jest.spyOn(mtproto, 'resolveStoredChannel').mockResolvedValue({
      peer: {}, entity: { id: '1234567890' }, channel: { isCreator: true },
    } as never);
    const onExported = jest.fn(async () => undefined);
    const beforeExport = jest.fn(async () => undefined);
    const controller = new AbortController();

    try {
      const exporting = creator.create({
        apiId: '123', apiHash: 'fixture', session: 'fixture',
        channel: { telegramChatId: '-1001234567890' },
        title: 'Integration link', requestNeeded: false,
        durable: {
          telegramChatId: '-1001234567890', telegramUserId: '43122',
          signal: controller.signal, beforeExport, onExported,
        },
      });
      const timedOut = expect(exporting).rejects.toThrow('could not create');
      await jest.advanceTimersByTimeAsync(20_001);
      await timedOut;
      controller.abort();
      await jest.advanceTimersByTimeAsync(40_001);
      expect(destroy).not.toHaveBeenCalled();
      if (sibling) await expect(sibling.getMe()).resolves.toEqual({ id: '43122' });

      const url = 'https://t.me/+controlled_late_ack';
      acceptInvite({ invite: { link: url, adminId: '43122' } });
      await jest.advanceTimersByTimeAsync(0);
      expect(onExported).toHaveBeenCalledWith(expect.objectContaining({ url, telegramCreatorUserId: '43122' }));
      expect(beforeExport).toHaveBeenCalledTimes(1);
      expect(physical._sender.send).toHaveBeenCalledTimes(1);
      expect(destroy).toHaveBeenCalledTimes(withPublication ? 0 : 1);
    } finally {
      if (sibling) await pool.close(sibling);
      jest.useRealTimers();
    }
  });
});

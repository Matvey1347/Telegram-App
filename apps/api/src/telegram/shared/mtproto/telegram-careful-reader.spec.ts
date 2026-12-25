import { Api, TelegramClient } from 'telegram';
import { RPCMessageToError } from 'telegram/errors';
import { StringSession } from 'telegram/sessions';
import {
  carefulTelegramReader,
  releaseCarefulReader,
  type TelegramCarefulRead,
} from './telegram-careful-reader';
import { withTelegramReadDeadline } from './telegram-publication-deadline';
import { TelegramMtprotoSessionPool } from './telegram-mtproto-session-pool';
import { TelegramMtprotoInviteLinks } from './telegram-mtproto-invite-links';

type Sent = {
  request: { className: string };
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
};
const flood = (seconds: number) =>
  RPCMessageToError(
    { errorMessage: `FLOOD_WAIT_${seconds}`, errorCode: 420 } as never,
    {} as never,
  );
const request = (name: string) =>
  ({
    className: name,
    classType: 'request',
    resolve: async () => undefined,
    getBytes: () => Buffer.alloc(0),
  }) as never;
const settle = () => jest.advanceTimersByTimeAsync(0);

/** The library's own client over a connection that records what is put on it. */
function connection() {
  const client = new TelegramClient(new StringSession(''), 1, 'hash', {});
  const sent: Sent[] = [];
  Object.assign(client, {
    _connectedDeferred: { promise: Promise.resolve() },
    _entityCache: { add: () => undefined },
    _sender: {
      addStateToQueue: (state: Sent) => sent.push(state),
    },
  });
  jest
    .spyOn(client.session, 'processEntities')
    .mockResolvedValue(undefined as never);
  return { client, sent, names: () => sent.map((s) => s.request.className) };
}
function care() {
  let reason: Error | null = null;
  return {
    stoppedBy: () => reason,
    pause: jest.fn(async () => undefined),
    spend: jest.fn(),
    stop: jest.fn(async (error: Error) => void (reason ??= error)),
  } satisfies TelegramCarefulRead;
}

describe('careful reads on a connection shared with publishing', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('sends one request at a time', async () => {
    const { client, sent, names } = connection();
    const view = carefulTelegramReader(client, care());
    const first = view.invoke(request('active'));
    const second = view.invoke(request('revoked'));
    await settle();
    expect(names()).toEqual(['active']);
    sent[0].resolve('a');
    await expect(first).resolves.toBe('a');
    await settle();
    expect(names()).toEqual(['active', 'revoked']);
    sent[1].resolve('b');
    await expect(second).resolves.toBe('b');
  });

  it('sends nothing after a rate limit, in this read or the next one', async () => {
    const { client, sent, names } = connection();
    const shared = care();
    const view = carefulTelegramReader(client, shared);
    const reads = Promise.allSettled([
      view.invoke(request('active')),
      view.invoke(request('revoked')),
      view.getMe(),
    ]);
    await settle();
    sent[0].reject(flood(900));
    for (const result of await reads)
      expect(result).toMatchObject({
        status: 'rejected',
        reason: { seconds: 900 },
      });
    await expect(
      carefulTelegramReader(client, shared).invoke(request('next channel')),
    ).rejects.toMatchObject({ seconds: 900 });
    expect(names()).toEqual(['active']);
    expect(shared.stop).toHaveBeenCalledTimes(1);
  });

  it('reports even a short limit at once and leaves publishing its own settings', async () => {
    const { client, sent, names } = connection();
    const shared = care();
    const read = carefulTelegramReader(client, shared).invoke(request('read'));
    const failed = expect(read).rejects.toMatchObject({ seconds: 3 });
    await settle();
    sent[0].reject(flood(3));
    await failed;
    expect(shared.stop).toHaveBeenCalledTimes(1);
    expect(client.floodSleepThreshold).toBe(60);
    const publication = client.invoke(request('publish'));
    await settle();
    sent[1].resolve('published');
    await expect(publication).resolves.toBe('published');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(names()).toEqual(['read', 'publish']);
  });

  it.each([
    ['a timeout', () => undefined],
    [
      'a server error',
      (sent: Sent[]) =>
        sent[0].reject(
          RPCMessageToError(
            { errorMessage: 'INTERDC_1_CALL_ERROR', errorCode: 500 } as never,
            {} as never,
          ),
        ),
    ],
  ])(
    'does not repeat a request in the library after %s',
    async (_name, end) => {
      const { client, sent, names } = connection();
      const shared = care();
      const read = carefulTelegramReader(client, shared).invoke(
        request('read'),
      );
      const failed = expect(read).rejects.toThrow();
      await settle();
      end(sent);
      await jest.advanceTimersByTimeAsync(60_000);
      await failed;
      expect(names()).toEqual(['read']);
      expect(shared.spend).toHaveBeenCalledTimes(1);
    },
  );

  it('pauses before every request and sends nothing if stopped meanwhile', async () => {
    const { client, sent, names } = connection();
    const shared = care();
    shared.pause.mockImplementation(
      () => new Promise((resolve) => setTimeout(resolve, 500)),
    );
    const view = carefulTelegramReader(client, shared);
    const first = view.invoke(request('one'));
    await jest.advanceTimersByTimeAsync(499);
    expect(names()).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    sent[0].resolve('ok');
    await expect(first).resolves.toBe('ok');
    const second = expect(view.invoke(request('two'))).rejects.toThrow('late');
    await jest.advanceTimersByTimeAsync(100);
    void shared.stop(new Error('too late'));
    await jest.advanceTimersByTimeAsync(400);
    await second;
    expect(names()).toEqual(['one']);
    expect(shared.spend).toHaveBeenCalledTimes(1);
  });

  it('keeps the connection for publishing when a link read runs out of time', async () => {
    const { client, sent, names } = connection();
    const closePhysical = jest.fn().mockResolvedValue(undefined);
    const pool = new TelegramMtprotoSessionPool<TelegramClient>(closePhysical);
    const publisher = await pool.acquire('session', 'app', async () => client);
    const read = withTelegramReadDeadline({
      timeoutMs: 5_000,
      label: 'Telegram channel history sync',
      // The same way `TelegramMtprotoClient.createClient` opens a careful read.
      create: async () =>
        carefulTelegramReader(pool.join('session', 'app')!, care()),
      close: async (view) => {
        await pool.close(releaseCarefulReader(view));
      },
      run: async (view) => {
        await view.invoke(request('page 1')).catch(() => undefined);
        return view.invoke(request('page 2'));
      },
    });
    const failed = expect(read).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(5_000);
    await failed;
    const publication = publisher.invoke(request('publish'));
    await settle();
    sent[1].resolve('published');
    await expect(publication).resolves.toBe('published');
    // The abandoned read goes no further either.
    await jest.advanceTimersByTimeAsync(60_000);
    expect(names()).toEqual(['page 1', 'publish']);
    expect(closePhysical).not.toHaveBeenCalled();
  });

  it('lets nothing continue before the stop is stored', async () => {
    const { client, sent, names } = connection();
    const shared = care();
    let store!: () => void;
    shared.stop.mockReturnValue(
      new Promise<undefined>((resolve) => (store = () => resolve(undefined))),
    );
    const view = carefulTelegramReader(client, shared);
    const done = jest.fn();
    const read = view.invoke(request('read')).catch(done);
    void view.invoke(request('next')).catch(() => undefined);
    await settle();
    sent[0].reject(flood(3));
    await jest.advanceTimersByTimeAsync(5_000);
    expect(done).not.toHaveBeenCalled();
    expect(names()).toEqual(['read']);
    store();
    await read;
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('downloads no photos, which would go past the request limit', async () => {
    const { client, sent } = connection();
    const download = jest.spyOn(
      TelegramClient.prototype,
      'downloadProfilePhoto',
    );
    const view = carefulTelegramReader(client, care());
    await expect(
      view.downloadProfilePhoto(new Api.InputPeerSelf()),
    ).resolves.toBeUndefined();
    expect(download).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('does not turn to importer counters after a refused link lookup', async () => {
    const { client, sent, names } = connection();
    const view = carefulTelegramReader(client, care());
    const links = new TelegramMtprotoInviteLinks({
      createClient: async () => view,
      closeClient: async () => undefined,
      resolveStoredChannel: async () => ({ peer: new Api.InputPeerSelf() }),
      telegramResolveTimeoutMs: 20_000,
      withTimeout: (promise: Promise<unknown>) => promise,
      mapInviteError: (error: unknown) => {
        throw error;
      },
    } as never);
    const read = links.getChannelInviteLink({
      apiId: '1',
      apiHash: 'hash',
      session: 'session',
      channel: {} as never,
      inviteLink: 'https://t.me/+AbCdEfGhIjKlMnOp',
      knownInvite: { revoked: false, requestNeeded: true } as never,
    });
    const failed = expect(read).rejects.toMatchObject({ seconds: 900 });
    await settle();
    expect(names()).toEqual(['messages.GetExportedChatInvite']);
    sent[0].reject(flood(900));
    await failed;
    expect(sent).toHaveLength(1);
  });
});

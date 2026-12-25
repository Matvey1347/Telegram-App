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
    stop: jest.fn((error: Error) => void (reason ??= error)),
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

  it('lets a publication through while the library waits out a short limit', async () => {
    const { client, sent, names } = connection();
    const shared = care();
    const read = carefulTelegramReader(client, shared).invoke(request('read'));
    await settle();
    sent[0].reject(flood(10));
    await settle();
    const publication = client.invoke(request('publish'));
    await settle();
    expect(names()).toEqual(['read', 'publish']);
    sent[1].resolve('published');
    await expect(publication).resolves.toBe('published');
    await jest.advanceTimersByTimeAsync(10_000);
    sent[2].resolve('links');
    await expect(read).resolves.toBe('links');
    expect(shared.stop).not.toHaveBeenCalled();
  });

  it('does not repeat a request in the library after its timeout', async () => {
    const { client, sent, names } = connection();
    const shared = care();
    const read = carefulTelegramReader(client, shared).invoke(request('read'));
    const failed = expect(read).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(12_000);
    sent[0].reject(flood(14));
    await jest.advanceTimersByTimeAsync(60_000);
    await failed;
    expect(names()).toEqual(['read']);
    expect(shared.stop).toHaveBeenCalledTimes(1);
    // Publishing keeps the library's own settings.
    expect(client.floodSleepThreshold).toBe(60);
    const publication = client.invoke(request('publish'));
    await settle();
    sent[1].resolve('published');
    await expect(publication).resolves.toBe('published');
  });

  it('keeps the connection for publishing when a link read runs out of time', async () => {
    const { client, sent, names } = connection();
    const closePhysical = jest.fn().mockResolvedValue(undefined);
    const pool = new TelegramMtprotoSessionPool<TelegramClient>(closePhysical);
    const acquire = (signal?: AbortSignal) =>
      pool.acquire('session', 'app', async () => client, signal);
    const publisher = await acquire();
    const read = withTelegramReadDeadline({
      timeoutMs: 5_000,
      label: 'Telegram channel history sync',
      // The same way `TelegramMtprotoClient.createClient` opens a careful read.
      create: async () => carefulTelegramReader(await acquire(), care()),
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

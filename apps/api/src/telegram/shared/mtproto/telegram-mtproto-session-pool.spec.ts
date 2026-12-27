import { withTelegramTrackedReadDeadline } from './telegram-operation-signal';
import {
  TelegramMtprotoSessionPool,
  TelegramOperatorSessionHandoff,
  TelegramSessionCloseError,
} from './telegram-mtproto-session-pool';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function harness() {
  const physical = {
    onError: undefined as ((error: Error) => void) | undefined,
    handlers: [] as string[],
    addEventHandler(this: { handlers: string[] }, value: string) {
      this.handlers.push(value);
    },
    read(this: { handlers: string[] }): string[] {
      return this.handlers;
    },
    send: jest.fn().mockResolvedValue('sent'),
    readAsync: jest.fn(),
    destroy: jest.fn().mockResolvedValue(undefined),
  };
  const open = jest.fn().mockResolvedValue(physical);
  const close = jest
    .fn()
    .mockImplementation(
      (client: typeof physical): Promise<void> =>
        client.destroy() as Promise<void>,
    );
  const pool = new TelegramMtprotoSessionPool<typeof physical>(close);
  return { physical, open, close, pool };
}

describe('shared physical Telegram session pool', () => {
  it('releases a timed-out CRM read while keeping a pending write fenced', async () => {
    jest.useFakeTimers();
    try {
      const h = harness();
      const crm = await h.pool.acquire('session', 'identity', h.open);
      h.pool.subscribeInvalidation(crm, jest.fn(), () => true);
      const reader = await h.pool.acquire('session', 'identity', h.open, undefined, 'borrower');
      const write = deferred<string>();
      h.physical.send.mockReturnValue(write.promise);
      const pendingWrite = reader.send();
      h.physical.readAsync.mockReturnValue(new Promise(() => undefined));
      const read = withTelegramTrackedReadDeadline(() => reader.readAsync(), 1_000, 'CRM read');
      const rejected = expect(read).rejects.toThrow('timed out');
      await jest.advanceTimersByTimeAsync(1_000);
      await rejected;
      await h.pool.close(reader);
      const reason = new TelegramOperatorSessionHandoff(Promise.resolve());
      const signal = new AbortController().signal;
      await expect(h.pool.yieldIdleCrmSession('session', 'identity', reason, signal)).rejects.toThrow('in use');
      write.resolve('sent');
      await pendingWrite;
      await h.pool.yieldIdleCrmSession('session', 'identity', reason, signal);
    } finally { jest.useRealTimers(); }
  });
  it('allows operator handoff after a cancelled background read stalls', async () => {
    const h = harness();
    const crm = await h.pool.acquire('session', 'identity', h.open);
    h.pool.subscribeInvalidation(crm, jest.fn(), () => true);
    const controller = new AbortController();
    const read = await h.pool.acquire('session', 'identity', h.open, controller.signal, 'read');
    h.physical.readAsync.mockReturnValue(new Promise(() => undefined));
    void read.readAsync();
    controller.abort();
    await h.pool.yieldIdleCrmSession(
      'session', 'identity', new TelegramOperatorSessionHandoff(Promise.resolve()),
      new AbortController().signal,
    );
    expect(h.close).toHaveBeenCalledTimes(1);
  });
  it('keeps an aborted CRM write fenced until it actually settles', async () => {
    const h = harness();
    const crm = await h.pool.acquire('session', 'identity', h.open);
    h.pool.subscribeInvalidation(crm, jest.fn(), () => true);
    const controller = new AbortController();
    const writer = await h.pool.acquire('session', 'identity', h.open, controller.signal, 'borrower');
    const pending = deferred<string>();
    h.physical.send.mockReturnValue(pending.promise);
    const send = writer.send();
    controller.abort();
    const reason = new TelegramOperatorSessionHandoff(Promise.resolve());
    const signal = new AbortController().signal;
    await expect(h.pool.yieldIdleCrmSession('session', 'identity', reason, signal))
      .rejects.toThrow('in use');
    pending.resolve('sent');
    await send;
    await h.pool.yieldIdleCrmSession('session', 'identity', reason, signal);
  });
  it('cancelling a background read leaves a concurrent publication connected', async () => {
    const h = harness();
    const publication = await h.pool.acquire('session', 'identity', h.open);
    const pending = deferred<string>();
    h.physical.send.mockReturnValue(pending.promise);
    const send = publication.send() as Promise<string>;
    const invalidated = jest.fn();
    h.pool.subscribeInvalidation(publication, invalidated);
    const controller = new AbortController();
    const read = await h.pool.acquire(
      'session',
      'identity',
      h.open,
      controller.signal,
      'read',
    );
    controller.abort();
    await Promise.resolve();
    expect(h.close).not.toHaveBeenCalled();
    expect(invalidated).not.toHaveBeenCalled();
    expect(publication.read()).toEqual([]);
    expect(() => read.read()).toThrow('closed');
    pending.resolve('sent');
    await expect(send).resolves.toBe('sent');
    await h.pool.close(read);
    await h.pool.close(publication);
    expect(h.close).toHaveBeenCalledTimes(1);
  });
  it('keeps a long-lived CRM client connected while short reads borrow its one transport', async () => {
    const h = harness();
    const crm = await h.pool.acquire('session', 'identity', h.open);
    crm.addEventHandler('crm-handler');
    const onError = jest.fn();
    crm.onError = onError;
    const request = await h.pool.acquire('session', 'identity', h.open);
    expect(request).not.toBe(crm);
    expect(request.read()).toEqual(['crm-handler']);
    expect(request.onError).toBe(onError);
    expect(h.open).toHaveBeenCalledTimes(1);
    await h.pool.close(request);
    await h.pool.close(request);
    expect(h.close).not.toHaveBeenCalled();
    expect(crm.read()).toEqual(['crm-handler']);
    expect(() => request.read()).toThrow('closed');
    await h.pool.close(crm);
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent connects and closes only after both borrowers finish', async () => {
    const h = harness();
    const connecting = deferred<typeof h.physical>();
    h.open.mockReturnValue(connecting.promise);
    const first = h.pool.acquire('session', 'identity', h.open);
    const second = h.pool.acquire('session', 'identity', h.open);
    await Promise.resolve();
    expect(h.open).toHaveBeenCalledTimes(1);
    connecting.resolve(h.physical);
    const [one, two] = await Promise.all([first, second]);
    await h.pool.close(one);
    expect(h.close).not.toHaveBeenCalled();
    await h.pool.close(two);
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it('an acquired borrower abort destroys the transport, invalidates siblings, and fences replacements until close', async () => {
    const h = harness();
    const closing = deferred<void>();
    h.close.mockReturnValue(closing.promise);
    const crm = await h.pool.acquire('session', 'identity', h.open);
    const controller = new AbortController();
    const request = await h.pool.acquire(
      'session',
      'identity',
      h.open,
      controller.signal,
    );
    controller.abort();
    await Promise.resolve();
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(() => crm.read()).toThrow('closed');
    expect(() => request.read()).toThrow('closed');
    let replacementReady = false;
    const replacement = h.pool
      .acquire('session', 'identity', h.open)
      .then((client) => {
        replacementReady = true;
        return client;
      });
    for (let index = 0; index < 5; index++) await Promise.resolve();
    expect(replacementReady).toBe(false);
    expect(h.open).toHaveBeenCalledTimes(1);
    closing.resolve();
    const next = await replacement;
    expect(h.open).toHaveBeenCalledTimes(2);
    await h.pool.close(request);
    await h.pool.close(crm);
    await h.pool.close(next);
  });

  it('a cancelled waiter does not evict a shared connect needed by another borrower', async () => {
    const h = harness();
    const connecting = deferred<typeof h.physical>();
    h.open.mockReturnValue(connecting.promise);
    const first = h.pool.acquire('session', 'identity', h.open);
    const controller = new AbortController();
    const second = h.pool.acquire(
      'session',
      'identity',
      h.open,
      controller.signal,
    );
    const rejected = expect(second).rejects.toThrow('read cancelled');
    controller.abort(new Error('read cancelled'));
    await rejected;
    expect(h.close).not.toHaveBeenCalled();
    connecting.resolve(h.physical);
    const crm = await first;
    expect(crm.read()).toEqual([]);
    expect(h.open).toHaveBeenCalledTimes(1);
    await h.pool.close(crm);
  });

  it('keeps a failed physical shutdown reserved and never opens a competing transport', async () => {
    const h = harness();
    const client = await h.pool.acquire('session', 'identity', h.open);
    h.close.mockRejectedValue(
      new TelegramSessionCloseError('shutdown unconfirmed'),
    );
    await expect(h.pool.close(client)).rejects.toThrow('shutdown unconfirmed');
    await expect(h.pool.acquire('session', 'identity', h.open)).rejects.toThrow(
      'shutdown unconfirmed',
    );
    expect(h.open).toHaveBeenCalledTimes(1);
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it('bounds a stuck last release and reserves the session until destroy actually completes', async () => {
    jest.useFakeTimers();
    try {
      const { pool, open, physical } = harness();
      const shutdown = deferred<void>();
      physical.destroy.mockReturnValueOnce(shutdown.promise);
      const client = await pool.acquire('session', 'identity', open);
      const released = jest.fn();
      const release = pool.close(client).then(released);
      const refused = jest.fn();
      const replacement = pool
        .acquire('session', 'identity', open)
        .catch(refused);

      await jest.advanceTimersByTimeAsync(4_999);
      expect(released).not.toHaveBeenCalled();
      expect(open).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(1);
      expect(released).toHaveBeenCalledWith(true);
      expect(refused).toHaveBeenCalledWith(
        expect.any(TelegramSessionCloseError),
      );
      await Promise.all([release, replacement]);
      await expect(pool.acquire('session', 'identity', open)).rejects.toThrow(
        'Telegram transport shutdown timed out',
      );
      expect(open).toHaveBeenCalledTimes(1);
      expect(physical.destroy).toHaveBeenCalledTimes(1);

      shutdown.resolve();
      await jest.advanceTimersByTimeAsync(0);
      const next = await pool.acquire('session', 'identity', open);
      expect(open).toHaveBeenCalledTimes(2);
      await pool.close(next);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('can retry a cleanly failed connect and isolates unpersisted login sessions', async () => {
    const h = harness();
    h.open.mockRejectedValueOnce(new Error('connect rejected'));
    await expect(h.pool.acquire('session', 'identity', h.open)).rejects.toThrow(
      'connect rejected',
    );
    const connected = await h.pool.acquire('session', 'identity', h.open);
    await h.pool.close(connected);
    const one = await h.pool.acquire(undefined, 'identity', h.open);
    const two = await h.pool.acquire(undefined, 'identity', h.open);
    expect(h.open).toHaveBeenCalledTimes(4);
    await h.pool.close(one);
    await h.pool.close(two);
  });

  it('rejects mismatched credentials without disturbing an active client', async () => {
    const h = harness();
    const client = await h.pool.acquire('session', 'identity', h.open);
    await expect(
      h.pool.acquire('session', 'other-identity', h.open),
    ).rejects.toThrow('credentials differ');
    expect(client.read()).toEqual([]);
    await h.pool.close(client);
  });
});

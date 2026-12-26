import { withTelegramPublicationDeadline } from './telegram-publication-deadline';
import { withSharedTelegramReadDeadline } from './telegram-shared-read-deadline';
import { Api, TelegramClient } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoClient } from './telegram-mtproto.client';
import { TelegramCrmMtprotoAdapter } from './telegram-crm-mtproto.adapter';
import {
  createTelegramMtprotoSession,
  closeTelegramMtprotoSession,
} from './telegram-mtproto-session.factory';

jest.mock('telegram', () => ({
  ...jest.requireActual<typeof import('telegram')>('telegram'),
  TelegramClient: jest.fn(),
}));
jest.mock('telegram/sessions', () => ({ StringSession: jest.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fakeClient() {
  const physical = {
    connect: jest.fn().mockResolvedValue(true),
    destroy: jest.fn().mockResolvedValue(undefined),
    disconnect: jest.fn().mockResolvedValue(undefined),
    onError: undefined as ((error: Error) => Promise<void>) | undefined,
    handlers: [] as unknown[],
    addEventHandler(this: { handlers: unknown[] }, handler: unknown) {
      this.handlers.push(handler);
    },
    removeEventHandler(this: { handlers: unknown[] }, handler: unknown) {
      this.handlers = this.handlers.filter((value) => value !== handler);
    },
    getMessages: jest.fn().mockResolvedValue([{ id: 1 }]),
    invoke: jest.fn(),
    getMe: jest.fn(),
  };
  // Match GramJS: onError is setter-only, so reading it cannot notify CRM.
  let errorHandler: ((error: Error) => Promise<void>) | undefined;
  Object.defineProperty(physical, 'onError', {
    set: (handler: (error: Error) => Promise<void>) => {
      errorHandler = handler;
    },
  });
  Object.defineProperty(physical, 'errorHandler', { get: () => errorHandler });
  return physical;
}
const config = (session: string) => ({
  apiId: '123',
  apiHash: 'hash',
  session,
});

describe('MTProto factory shared physical connection', () => {
  it('times out a stalled read without interrupting a publication on the same session', async () => {
    jest.useFakeTimers();
    const physical = fakeClient();
    const stalled = deferred<unknown>();
    physical.getMessages.mockReturnValueOnce(stalled.promise as never);
    physical.invoke.mockResolvedValue({ id: 42 });
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const credentials = config('safe-invite-read');
    const publication = await createTelegramMtprotoSession(credentials);
    const read = withSharedTelegramReadDeadline({
      key: credentials.session, timeoutMs: 100, label: 'invite read',
      create: () => createTelegramMtprotoSession(credentials),
      close: closeTelegramMtprotoSession,
      run: (client) => client.getMessages('channel', { limit: 1 }),
    });
    const result = expect(read).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(100);
    await result;
    expect(physical.destroy).not.toHaveBeenCalled();
    await expect(publication.invoke({} as never)).resolves.toEqual({ id: 42 });
    stalled.resolve([]);
    await jest.runAllTimersAsync();
    await closeTelegramMtprotoSession(publication);
    jest.useRealTimers();
  });

  it('refuses another read and stops late work after the deadline', async () => {
    jest.useFakeTimers();
    const physical = fakeClient();
    const stalled = deferred<unknown>();
    physical.getMessages.mockReturnValueOnce(stalled.promise as never);
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const credentials = config('safe-invite-late');
    const input = {
      key: credentials.session, timeoutMs: 100, label: 'invite read',
      create: () => createTelegramMtprotoSession(credentials), close: closeTelegramMtprotoSession,
      run: async (client: TelegramClient) => {
        await client.getMessages('channel', { limit: 1 });
        return client.getMessages('channel', { limit: 1 });
      },
    };
    const read = withSharedTelegramReadDeadline(input);
    const result = expect(read).rejects.toThrow('timed out');
    await jest.advanceTimersByTimeAsync(100);
    await result;
    await expect(withSharedTelegramReadDeadline(input)).rejects.toThrow('already in progress');
    stalled.resolve([]);
    await jest.runAllTimersAsync();
    expect(physical.getMessages).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('stops further invite requests after Telegram reports a flood wait', async () => {
    const physical = fakeClient();
    physical.invoke.mockRejectedValueOnce(new Error('FLOOD_WAIT_30'));
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const credentials = config('safe-invite-flood');
    const run = withSharedTelegramReadDeadline({
      key: credentials.session, timeoutMs: 1000, label: 'invite read',
      create: () => createTelegramMtprotoSession(credentials), close: closeTelegramMtprotoSession,
      run: async (client) => {
        try { await client.invoke({} as never); } catch { /* caller attempts another page */ }
        return client.invoke({} as never);
      },
    });
    await expect(run).rejects.toThrow('FLOOD_WAIT_30');
    expect(physical.invoke).toHaveBeenCalledTimes(1);
  });
  it('serves a short queue read through the CRM connection without disconnecting its update handler', async () => {
    const physical = fakeClient();
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const crm = await createTelegramMtprotoSession(config('crm-short-read'));
    const handler = jest.fn();
    crm.addEventHandler(handler);
    const request = await createTelegramMtprotoSession(
      config('crm-short-read'),
    );
    await expect(request.getMessages('channel', { limit: 1 })).resolves.toEqual(
      [{ id: 1 }],
    );
    await closeTelegramMtprotoSession(request);
    await closeTelegramMtprotoSession(request);
    expect(physical.connect).toHaveBeenCalledTimes(1);
    expect(physical.destroy).not.toHaveBeenCalled();
    expect(physical.handlers).toEqual([handler]);
    await closeTelegramMtprotoSession(crm);
    expect(physical.destroy).toHaveBeenCalledTimes(1);
  });

  it('waits for the pooled session before creating an isolated client with no request retries', async () => {
    const pooled = fakeClient();
    const isolated = fakeClient();
    const construct = jest.mocked(TelegramClient);
    construct
      .mockImplementationOnce(() => pooled as never)
      .mockImplementationOnce(() => isolated as never);
    const credentials = config('conversion-single-request');
    const crm = await createTelegramMtprotoSession(credentials);
    const cancellation = createTelegramMtprotoSession(
      credentials,
      undefined,
      true,
    );
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(isolated.connect).not.toHaveBeenCalled();
    } finally {
      await closeTelegramMtprotoSession(crm);
    }
    const client = await cancellation;
    try {
      expect(client).not.toBe(crm);
      expect(construct).toHaveBeenLastCalledWith(
        expect.anything(),
        123,
        'hash',
        expect.objectContaining({ requestRetries: 1 }),
      );
      expect(pooled.destroy).toHaveBeenCalledTimes(1);
    } finally {
      await closeTelegramMtprotoSession(client);
    }
  });

  it('notifies CRM once on borrower abort, permits detach, and waits for destruction before reconnecting', async () => {
    const physical = fakeClient();
    const nextPhysical = fakeClient();
    const closing = deferred<void>();
    physical.destroy.mockReturnValue(closing.promise);
    jest
      .mocked(TelegramClient)
      .mockImplementationOnce(() => physical as never)
      .mockImplementationOnce(() => nextPhysical as never);
    const crm = await new TelegramCrmMtprotoAdapter().open(
      config('crm-borrower-abort'),
    );
    const crmErrors: Error[] = [];
    let crmClosing: Promise<void> | undefined;
    const detach = crm.onUpdate(jest.fn(), (error) => {
      crmErrors.push(error);
      detach();
      crmClosing = crm.close();
    });
    expect(physical.onError).toBeUndefined();
    const controller = new AbortController();
    const request = await createTelegramMtprotoSession(
      config('crm-borrower-abort'),
      controller.signal,
    );
    controller.abort();
    for (let index = 0; index < 5; index++) await Promise.resolve();
    expect(crmErrors).toHaveLength(1);
    expect(physical.handlers).toEqual([]);
    expect(() => request.getMessages('channel', {})).toThrow('closed');
    let reconnected = false;
    const reconnecting = createTelegramMtprotoSession(
      config('crm-borrower-abort'),
    ).then((client) => {
      reconnected = true;
      return client;
    });
    for (let index = 0; index < 5; index++) await Promise.resolve();
    expect(reconnected).toBe(false);
    expect(nextPhysical.connect).not.toHaveBeenCalled();
    closing.resolve();
    const replacement = await reconnecting;
    await crmClosing;
    await closeTelegramMtprotoSession(request);
    expect(nextPhysical.connect).toHaveBeenCalledTimes(1);
    await closeTelegramMtprotoSession(replacement);
  });

  it('closes the physical transport when an earlier deadline abort listener closes its borrower first', async () => {
    const physical = fakeClient();
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const crm = await createTelegramMtprotoSession(
      config('publication-abort-order'),
    );
    const controller = new AbortController();
    const started = deferred<void>();
    const running = deferred<void>();
    const publication = withTelegramPublicationDeadline({
      timeoutMs: 60_000,
      signal: controller.signal,
      create: (signal) =>
        createTelegramMtprotoSession(config('publication-abort-order'), signal),
      close: closeTelegramMtprotoSession,
      run: () => {
        started.resolve();
        return running.promise;
      },
    });
    const rejected = expect(publication).rejects.toThrow(
      'publication cancelled',
    );
    await started.promise;
    controller.abort();
    await rejected;
    expect(physical.destroy).toHaveBeenCalledTimes(1);
    expect(() => crm.getMessages('channel', {})).toThrow('closed');
    await closeTelegramMtprotoSession(crm);
    running.resolve();
  });

  it('cleans up a failed connection before retrying the same persisted session', async () => {
    const failed = fakeClient();
    failed.connect.mockRejectedValue(new Error('connection refused'));
    const next = fakeClient();
    jest
      .mocked(TelegramClient)
      .mockImplementationOnce(() => failed as never)
      .mockImplementationOnce(() => next as never);
    await expect(
      createTelegramMtprotoSession(config('failed-connect')),
    ).rejects.toThrow('connection refused');
    expect(failed.destroy).toHaveBeenCalledTimes(1);
    const retry = await createTelegramMtprotoSession(config('failed-connect'));
    expect(next.connect).toHaveBeenCalledTimes(1);
    await closeTelegramMtprotoSession(retry);
  });

  it('retains ownership across a cancelled connect that resolves late', async () => {
    const late = fakeClient();
    const connected = deferred<boolean>();
    late.connect.mockReturnValue(connected.promise);
    const next = fakeClient();
    jest
      .mocked(TelegramClient)
      .mockImplementationOnce(() => late as never)
      .mockImplementationOnce(() => next as never);
    const controller = new AbortController();
    const opening = createTelegramMtprotoSession(
      config('late-connect'),
      controller.signal,
    );
    for (let index = 0; index < 5; index++) await Promise.resolve();
    const cancelled = expect(opening).rejects.toThrow('cancel connect');
    controller.abort(new Error('cancel connect'));
    await cancelled;
    const replacement = createTelegramMtprotoSession(config('late-connect'));
    for (let index = 0; index < 5; index++) await Promise.resolve();
    expect(next.connect).not.toHaveBeenCalled();
    connected.resolve(true);
    const client = await replacement;
    // Abort interrupts the in-flight attempt; its late continuation closes
    // again before the physical session lease may pass to the replacement.
    expect(late.destroy).toHaveBeenCalledTimes(2);
    expect(next.connect).toHaveBeenCalledTimes(1);
    await closeTelegramMtprotoSession(client);
  });

  it('hands off the idle CRM session after confirmed close and resumes CRM after the isolated operation', async () => {
    const pooled = fakeClient();
    const isolated = fakeClient();
    const resumed = fakeClient();
    const unrelated = fakeClient();
    const closing = deferred<void>();
    pooled.destroy.mockReturnValue(closing.promise);
    const construct = jest.mocked(TelegramClient);
    construct
      .mockImplementationOnce(() => pooled as never)
      .mockImplementationOnce(() => unrelated as never)
      .mockImplementationOnce(() => isolated as never)
      .mockImplementationOnce(() => resumed as never);

    const credentials = config('operator-handoff');
    const adapter = new TelegramCrmMtprotoAdapter();
    const crm = await adapter.open(credentials);
    const other = await createTelegramMtprotoSession(
      config('unrelated-handoff'),
    );
    const reconnect = deferred<Awaited<ReturnType<typeof adapter.open>>>();
    const suspended = jest.fn(async (error: Error) => {
      detach();
      await crm.close();
      await (error as Error & { finished?: Promise<void> }).finished;
      reconnect.resolve(await adapter.open(credentials));
    });
    const detach = crm.onUpdate(jest.fn(), suspended, () => true);

    const channelId = returnBigInt(42);
    const peer = new Api.InputPeerChannel({
      channelId,
      accessHash: returnBigInt(1),
    });
    const telegram = new TelegramMtprotoClient();
    jest
      .spyOn(telegram, 'resolveStoredChannel')
      .mockResolvedValue({ peer, channel: { isCreator: true } } as never);
    isolated.getMe.mockResolvedValue(
      new Api.User({ id: returnBigInt(41), self: true }),
    );
    const deleteStarted = deferred<void>();
    const acknowledgement = deferred<Api.UpdateShort>();
    isolated.invoke.mockImplementation((request: unknown) => {
      if (request instanceof Api.messages.DeleteScheduledMessages) {
        expect(request.id).toEqual([812]);
        deleteStarted.resolve();
        return acknowledgement.promise;
      }
      return Promise.resolve({ messages: [] });
    });
    const ack = new Api.UpdateShort({
      date: 1,
      update: new Api.UpdateDeleteScheduledMessages({
        peer: new Api.PeerChannel({ channelId }),
        messages: [812],
      }),
    });
    const recordDeletionAck = jest.fn().mockResolvedValue(undefined);
    const pending = telegram.deleteScheduledPost({
      ...credentials,
      channel: { telegramChatId: '42' },
      messageIds: ['812'],
      scheduleAt: new Date(Date.now() + 60_000),
      verifyBeforeDelete: jest.fn(),
      operatorWithdrawal: {
        telegramUserId: '41',
        markDispatching: jest.fn().mockResolvedValue(undefined),
        recordNotDispatched: jest.fn(),
        recordDeletionAck,
      },
    });
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(suspended).toHaveBeenCalledTimes(1);
      expect(pooled.destroy).toHaveBeenCalledTimes(1);
      expect(isolated.connect).not.toHaveBeenCalled();
      await expect(other.getMessages('channel', { limit: 1 })).resolves.toEqual(
        [{ id: 1 }],
      );
      expect(unrelated.destroy).not.toHaveBeenCalled();

      closing.resolve();
      await Promise.race([deleteStarted.promise, pending]);
      expect(construct).toHaveBeenLastCalledWith(
        expect.anything(),
        123,
        'hash',
        expect.objectContaining({ requestRetries: 1 }),
      );
      expect(resumed.connect).not.toHaveBeenCalled();
      acknowledgement.resolve(ack);
      await pending;
      const deletes = isolated.invoke.mock.calls.filter(
        ([request]) => request instanceof Api.messages.DeleteScheduledMessages,
      );
      expect(deletes).toHaveLength(1);
      expect(recordDeletionAck).toHaveBeenCalledTimes(1);
      const nextCrm = await reconnect.promise;
      expect(resumed.connect).toHaveBeenCalledTimes(1);
      await nextCrm.close();
    } finally {
      closing.resolve();
      acknowledgement.resolve(ack);
      await pending.catch(() => undefined);
      detach();
      await crm.close();
      await closeTelegramMtprotoSession(other);
    }
  });

  it('does not start an isolated operator client after unconfirmed CRM transport shutdown', async () => {
    const pooled = fakeClient();
    pooled.destroy.mockRejectedValue(new Error('synthetic close failure'));
    const construct = jest
      .mocked(TelegramClient)
      .mockImplementation(() => pooled as never);
    const credentials = config('operator-unconfirmed-shutdown');
    const crm = await new TelegramCrmMtprotoAdapter().open(credentials);
    const detach = crm.onUpdate(jest.fn(), jest.fn(), () => true);
    try {
      await expect(
        createTelegramMtprotoSession(
          credentials,
          AbortSignal.timeout(100),
          true,
          'operator-withdrawal',
        ),
      ).rejects.toThrow('shutdown could not be confirmed');
      expect(pooled.connect).toHaveBeenCalledTimes(1);
    } finally {
      detach();
      await crm.close().catch(() => undefined);
    }
  });

  it('leaves a CRM request and any additional shared borrower alone', async () => {
    const pooled = fakeClient();
    const pendingRpc = deferred<unknown>();
    const state = { pts: 1, qts: 0, date: 1, seq: 1 };
    jest.mocked(TelegramClient).mockImplementation(() => pooled as never);
    const credentials = config('operator-busy-crm');
    const crm = await new TelegramCrmMtprotoAdapter().open(credentials);
    const invalidated = jest.fn();
    const canYield = jest.fn().mockReturnValue(false);
    const detach = crm.onUpdate(jest.fn(), invalidated, canYield);
    const read = await createTelegramMtprotoSession(credentials);
    const tryHandoff = () =>
      createTelegramMtprotoSession(
        credentials,
        AbortSignal.timeout(100),
        true,
        'operator-withdrawal',
      );
    try {
      await expect(tryHandoff()).rejects.toThrow('in use');
      await closeTelegramMtprotoSession(read);
      await expect(tryHandoff()).rejects.toThrow('in use');
      canYield.mockReturnValue(true);
      pooled.invoke.mockReturnValueOnce(pendingRpc.promise);
      const active = crm.getState();
      await expect(tryHandoff()).rejects.toThrow('in use');
      pendingRpc.resolve(state);
      await active;
      expect(invalidated).not.toHaveBeenCalled();
      expect(pooled.destroy).not.toHaveBeenCalled();
    } finally {
      pendingRpc.resolve(state);
      detach();
      await closeTelegramMtprotoSession(read);
      await crm.close();
    }
  });

  it('does not release or replace a physical session after unconfirmed shutdown', async () => {
    const physical = fakeClient();
    physical.destroy.mockRejectedValue(new Error('destroy failed'));
    physical.disconnect.mockRejectedValue(new Error('disconnect failed'));
    jest.mocked(TelegramClient).mockImplementation(() => physical as never);
    const client = await createTelegramMtprotoSession(config('failed-close'));
    await expect(closeTelegramMtprotoSession(client)).rejects.toThrow(
      'shutdown could not be confirmed',
    );
    await expect(
      createTelegramMtprotoSession(config('failed-close')),
    ).rejects.toThrow('shutdown could not be confirmed');
    expect(physical.connect).toHaveBeenCalledTimes(1);
    expect(physical.destroy).toHaveBeenCalledTimes(1);
  });
});

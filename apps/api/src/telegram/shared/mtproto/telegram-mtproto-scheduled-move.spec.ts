import { Api, errors } from 'telegram';
import {
  editTelegramScheduledMessagesDate,
  TelegramScheduledMoveRefused,
} from './telegram-mtproto-scheduled-move';
import { TelegramMtprotoSessionPool } from './telegram-mtproto-session-pool';

const scheduleAt = new Date(Date.now() + 120 * 60_000);
const params = (
  overrides: Partial<{
    timeoutMs: number;
    instants: Date[];
    session: string;
    releaseAfterMs: number;
  }> = {},
) => ({
  apiId: '1',
  apiHash: 'h',
  session: 's',
  channel: { username: 'test' },
  messageIds: ['11', '12'],
  scheduleAt,
  instants: [new Date(Date.now() + 60 * 60_000)],
  cutoffMs: 2 * 60_000,
  timeoutMs: 20_000,
  ...overrides,
});
const rights =
  (isCreator = true, editMessages = false) =>
  () =>
    Promise.resolve({
      peer: new Api.InputPeerSelf(),
      channel: { isCreator, adminRights: { editMessages } },
    });

function transport(resolve = rights()) {
  // One actual request each: the sender, never invoke() with its retries.
  const invoke = jest.fn((request: unknown) => Promise.resolve(request));
  const client = {
    _sender: { send: invoke },
    getInputEntity: (peer: unknown) => Promise.resolve(peer),
  };
  const close = jest.fn<Promise<void>, [unknown]>(() => Promise.resolve());
  const context = {
    createClient: jest.fn(() => Promise.resolve(client)),
    closeClient: close,
    resolveStoredChannel: resolve,
  };
  const edit = (overrides = {}) =>
    editTelegramScheduledMessagesDate(context as never, params(overrides));
  return { invoke, client, close, context, edit };
}

describe('editTelegramScheduledMessagesDate', () => {
  it('changes only the schedule date of every message, in whole seconds', async () => {
    const { invoke, client, close, edit } = transport(rights(false, true));

    await edit();

    const requests = invoke.mock.calls.map(
      ([request]) => request as Api.messages.EditMessage,
    );
    expect(requests.map((request) => request.id)).toEqual([11, 12]);
    for (const request of requests) {
      expect(request).toBeInstanceOf(Api.messages.EditMessage);
      expect(request.scheduleDate).toBe(
        Math.floor(scheduleAt.getTime() / 1000),
      );
      // No content is resent: text, media and markup stay as scheduled.
      expect(request.message).toBeUndefined();
      expect(request.media).toBeUndefined();
    }
    expect(close).toHaveBeenCalledWith(client);
  });

  it('never fires its connect signal once the borrow is granted', async () => {
    const { context, edit } = transport();

    await edit({ session: 'granted', timeoutMs: 20 });
    await new Promise((resolve) => setTimeout(resolve, 40));
    const [, signal] = context.createClient.mock.calls[0] as unknown as [
      unknown,
      AbortSignal,
    ];
    expect(signal.aborted).toBe(false);
  });

  it('treats an unchanged message as already moved', async () => {
    const { invoke, edit } = transport();
    invoke.mockRejectedValueOnce({ errorMessage: 'MESSAGE_NOT_MODIFIED' });

    await expect(edit()).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('reports a Telegram refusal as definite and stops', async () => {
    const { invoke, edit } = transport();
    invoke.mockRejectedValueOnce(
      new errors.RPCError('MESSAGE_ID_INVALID', {} as never, 400),
    );

    await expect(edit()).rejects.toThrow(TelegramScheduledMoveRefused);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a lost connection', new Error('socket closed')],
    [
      'a Telegram server error',
      new errors.RPCError('INTERNAL', {} as never, 500),
    ],
  ])('passes %s on as an unknown outcome', async (_, failure) => {
    const { invoke, edit } = transport();
    invoke.mockRejectedValueOnce(failure);

    const error = await edit().catch((caught: unknown) => caught);
    expect(error).toBe(failure);
    expect(error).not.toBeInstanceOf(TelegramScheduledMoveRefused);
  });

  it('refuses without editing when the account cannot edit messages', async () => {
    const { invoke, edit } = transport(rights(false, false));

    await expect(edit()).rejects.toThrow(TelegramScheduledMoveRefused);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('sends no further edit once the budget is spent, checked right before each request', async () => {
    const { invoke, edit } = transport();
    const clock = jest.spyOn(performance, 'now');
    const start = performance.now();
    clock.mockReturnValue(start);
    invoke.mockImplementationOnce((request: unknown) => {
      // The event loop stalls past the budget during the first edit.
      clock.mockReturnValue(start + 30_000);
      return Promise.resolve(request);
    });

    const error = await edit().catch((caught: unknown) => caught);
    clock.mockRestore();
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TelegramScheduledMoveRefused);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('sends no further edit once an instant reaches the cutoff', async () => {
    const { invoke, edit } = transport();
    const clock = jest.spyOn(Date, 'now');
    const start = Date.now();
    invoke.mockImplementationOnce((request: unknown) => {
      // The earlier instant (an hour ahead) is now within the cutoff.
      clock.mockReturnValue(start + 59 * 60_000);
      return Promise.resolve(request);
    });

    await expect(edit()).rejects.toThrow(/cutoff/);
    clock.mockRestore();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('stops waiting at the bound, then returns its borrow when the request settles', async () => {
    const { invoke, close, edit } = transport();
    let settle!: () => void;
    invoke.mockImplementationOnce(
      () => new Promise<void>((resolve) => (settle = resolve)),
    );

    await expect(edit({ timeoutMs: 20 })).rejects.toThrow(/timed out/);
    expect(close).not.toHaveBeenCalled();

    settle();
    await new Promise((resolve) => setImmediate(resolve));
    // The budget is spent: the second message is not edited any more.
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('editTelegramScheduledMessagesDate sends each edit exactly once', () => {
  it.each([
    [
      'a flood wait, as a refusal',
      new errors.FloodWaitError({} as never),
      true,
    ],
    [
      'a server error, as an unknown outcome',
      new errors.RPCError('INTERNAL', {} as never, 500),
      false,
    ],
  ])('never re-sends after %s', async (_, failure, refused) => {
    const { invoke, edit } = transport();
    invoke.mockRejectedValueOnce(failure);

    const error = await edit({ session: `once-${String(refused)}` }).catch(
      (caught: unknown) => caught,
    );
    expect(error instanceof TelegramScheduledMoveRefused).toBe(refused);
    // One actual request; nothing more for this or the next message.
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('checks again right before the send, after the request is resolved', async () => {
    const { client, invoke, edit } = transport();
    const clock = jest.spyOn(performance, 'now');
    const start = performance.now();
    clock.mockReturnValue(start);
    (
      client as { getInputEntity: (peer: unknown) => Promise<unknown> }
    ).getInputEntity = (peer) => {
      // Resolving stalls past the budget.
      clock.mockReturnValue(start + 30_000);
      return Promise.resolve(peer);
    };

    await expect(edit({ session: 'resolve-stall' })).rejects.toThrow(/budget/);
    clock.mockRestore();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('sends nothing once the caller stopped waiting, whatever the clocks say', async () => {
    const { invoke, edit } = transport();
    // The monotonic budget never runs out here: only the stop counts.
    const clock = jest.spyOn(performance, 'now').mockReturnValue(0);
    let settle!: () => void;
    invoke.mockImplementationOnce(
      () => new Promise<void>((resolve) => (settle = resolve)),
    );

    await expect(edit({ session: 'stopped', timeoutMs: 20 })).rejects.toThrow(
      /timed out/,
    );
    settle();
    await new Promise((resolve) => setImmediate(resolve));
    clock.mockRestore();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe('editTelegramScheduledMessagesDate per account', () => {
  it('runs one move per account at a time; another account is not held up', async () => {
    const { invoke, edit } = transport();
    let settle!: () => void;
    invoke.mockImplementationOnce(
      () => new Promise<void>((resolve) => (settle = resolve)),
    );
    const first = edit({ session: 'account-a' }).catch(() => undefined);
    await new Promise((resolve) => setImmediate(resolve));

    await expect(edit({ session: 'account-a' })).rejects.toThrow(
      /still in flight/,
    );
    expect(invoke).toHaveBeenCalledTimes(1);
    await expect(edit({ session: 'account-b' })).resolves.toBeUndefined();

    settle();
    await first;
    await expect(edit({ session: 'account-a' })).resolves.toBeUndefined();
  });

  it('gives the borrow back and frees the account after the release bound', async () => {
    const { invoke, close, edit } = transport();
    let settle!: () => void;
    invoke.mockImplementationOnce(
      () => new Promise<void>((resolve) => (settle = resolve)),
    );

    await expect(
      edit({ session: 'account-c', timeoutMs: 10, releaseAfterMs: 30 }),
    ).rejects.toThrow(/timed out/);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(close).toHaveBeenCalledTimes(1);
    // The account is free, while the old request still hangs.
    await expect(edit({ session: 'account-c' })).resolves.toBeUndefined();

    // When the old request finally settles it sends nothing more.
    const sent = invoke.mock.calls.length;
    settle();
    await new Promise((resolve) => setImmediate(resolve));
    expect(invoke).toHaveBeenCalledTimes(sent);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('never frees a newer move when an older released one settles late', async () => {
    const { invoke, edit } = transport();
    let settleOld!: () => void;
    let settleNew!: () => void;
    invoke
      .mockImplementationOnce(
        () => new Promise<void>((resolve) => (settleOld = resolve)),
      )
      .mockImplementationOnce(
        () => new Promise<void>((resolve) => (settleNew = resolve)),
      );

    await expect(
      edit({ session: 'account-e', timeoutMs: 10, releaseAfterMs: 20 }),
    ).rejects.toThrow(/timed out/);
    await new Promise((resolve) => setTimeout(resolve, 40));
    const newer = edit({ session: 'account-e' }).catch(() => undefined);
    await new Promise((resolve) => setImmediate(resolve));

    settleOld();
    await new Promise((resolve) => setImmediate(resolve));
    // The newer move is still in flight: a third one must wait.
    await expect(edit({ session: 'account-e' })).rejects.toThrow(
      /still in flight/,
    );
    settleNew();
    await newer;
  });

  it('sends nothing on a borrow it has already given back', async () => {
    const { invoke, edit } = transport();
    let settle!: () => void;
    invoke.mockImplementationOnce(
      () => new Promise<void>((resolve) => (settle = resolve)),
    );
    // Released while the budget still runs.
    const moving = edit({
      session: 'account-f',
      timeoutMs: 1_000,
      releaseAfterMs: 20,
    });
    await new Promise((resolve) => setTimeout(resolve, 40));

    settle();
    await expect(moving).rejects.toThrow(/stopped/);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('frees the account at once when connecting fails', async () => {
    const { context, edit } = transport();
    context.createClient.mockRejectedValueOnce(new Error('connect failed'));

    await expect(edit({ session: 'account-d' })).rejects.toThrow(
      'connect failed',
    );
    await expect(edit({ session: 'account-d' })).resolves.toBeUndefined();
  });
});

describe('editTelegramScheduledMessagesDate on the shared session pool', () => {
  it('never interrupts a publication of the same account in flight', async () => {
    const closePhysical = jest.fn(() => Promise.resolve());
    const pool = new TelegramMtprotoSessionPool<{ invoke: jest.Mock }>(
      closePhysical,
    );
    let sent = false;
    const physical = {
      // The move's edit hangs on the shared transport.
      _sender: { send: jest.fn(() => new Promise(() => undefined)) },
      getInputEntity: (peer: unknown) => Promise.resolve(peer),
      invoke: jest.fn(() => Promise.resolve((sent = true))),
    };
    const open = () => Promise.resolve(physical);
    const publishing = new AbortController();
    const publication = await pool.acquire(
      'session',
      'app',
      open,
      publishing.signal,
    );
    const context = {
      createClient: () => pool.acquire('session', 'app', open),
      closeClient: (client: object) => pool.close(client as never),
      resolveStoredChannel: rights(),
    };

    await expect(
      editTelegramScheduledMessagesDate(
        context as never,
        params({ session: 'pooled', timeoutMs: 20, releaseAfterMs: 40 }),
      ),
    ).rejects.toThrow(/timed out/);

    // The publication's view of the shared transport is still open and works.
    await expect(publication.invoke('send')).resolves.toBe(true);
    expect(sent).toBe(true);
    expect(closePhysical).not.toHaveBeenCalled();
    await pool.close(publication);
  });

  it('gives up a hung connect at its budget without holding the next publication', async () => {
    const closePhysical = jest.fn(() => Promise.resolve());
    const pool = new TelegramMtprotoSessionPool<object>(closePhysical);
    const physical = {
      _sender: { send: jest.fn(() => Promise.resolve()) },
      getInputEntity: (peer: unknown) => Promise.resolve(peer),
      invoke: jest.fn(() => Promise.resolve('sent')),
    };
    let opened = 0;
    // The first connect hangs until it is abandoned; the next one succeeds.
    const open = (signal: AbortSignal) =>
      ++opened === 1
        ? new Promise<typeof physical>((_, reject) =>
            signal.addEventListener('abort', () =>
              reject(new Error('aborted')),
            ),
          )
        : Promise.resolve(physical);
    const context = {
      createClient: (_: unknown, signal?: AbortSignal) =>
        pool.acquire('session', 'app', open, signal),
      closeClient: (client: object) => pool.close(client),
      resolveStoredChannel: rights(),
    };

    await expect(
      editTelegramScheduledMessagesDate(
        context as never,
        params({ session: 'hung-connect', timeoutMs: 20 }),
      ),
    ).rejects.toThrow();

    const publishing = new AbortController();
    const publication = (await pool.acquire(
      'session',
      'app',
      open,
      publishing.signal,
    )) as typeof physical;
    await expect(publication.invoke()).resolves.toBe('sent');
    expect(opened).toBe(2);
    await pool.close(publication);
  });
});

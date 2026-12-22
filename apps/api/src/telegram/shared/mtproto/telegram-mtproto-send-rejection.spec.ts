import { Api, type TelegramClient } from 'telegram';
import { invoke } from 'telegram/client/users';
import { RPCMessageToError } from 'telegram/errors';
import { publishTelegramPost } from './telegram-mtproto-publish-post';
import { watchTelegramSendAttempts } from './telegram-mtproto-send-rejection';

const rpc = (errorMessage: string, errorCode: number) =>
  RPCMessageToError(
    { errorMessage, errorCode } as never,
    {
      className: 'messages.SendMessage',
    } as never,
  );

function harness(parts = ['first']) {
  const sendText = jest.fn().mockResolvedValue({ id: 1 });
  const client = {
    getEntity: jest.fn().mockResolvedValue({}),
  } as unknown as TelegramClient;
  const deps = {
    create: jest.fn().mockResolvedValue(client),
    close: jest.fn().mockResolvedValue(undefined),
    resolve: jest.fn(),
    parse: (text: string) => ({ text, entities: [] }),
    downloadImage: jest.fn(),
    sendText,
    serialize: jest.fn(),
  };
  const params = {
    apiId: '1',
    apiHash: 'hash',
    session: 'session',
    channelRef: '@fixture',
    html: parts[0],
    textHtmlParts: parts,
    imageUrls: [] as string[],
  };
  const publish = () =>
    publishTelegramPost(deps, params).then(
      () => {
        throw new Error('expected a failure');
      },
      (error: unknown) => error as Record<string, unknown>,
    );
  return { deps, params, client, sendText, publish };
}

describe('MTProto publication failure classification', () => {
  it('marks a failure before the first send as rejected and retryable', async () => {
    const h = harness();
    h.params.imageUrls = ['https://example.invalid/a.jpg'];
    h.deps.downloadImage.mockRejectedValue(new Error('download failed'));
    await expect(h.publish()).resolves.toMatchObject({
      explicitRejected: true,
      notSent: true,
      errorCode: 408,
    });
    expect(h.sendText).not.toHaveBeenCalled();
  });

  it('keeps the RPC code of a refusal before the first send', async () => {
    const h = harness();
    (h.client.getEntity as jest.Mock).mockRejectedValue(
      rpc('AUTH_KEY_UNREGISTERED', 401),
    );
    const error = await h.publish();
    expect(error).toMatchObject({ explicitRejected: true, errorCode: 401 });
    expect(error.notSent).toBeUndefined();
  });

  it('treats missing posting rights as a definite refusal', async () => {
    const h = harness();
    (h.client.getEntity as jest.Mock).mockResolvedValue(
      new Api.Channel({
        id: 42 as never,
        broadcast: true,
        title: 'Fixture',
        date: 0,
        photo: new Api.ChatPhotoEmpty(),
      }),
    );
    await expect(h.publish()).resolves.toMatchObject({
      explicitRejected: true,
      errorCode: 403,
    });
  });

  it.each([
    ['CHAT_WRITE_FORBIDDEN', 403, { errorCode: 403 }],
    ['CHAT_ADMIN_REQUIRED', 400, { errorCode: 400 }],
    ['FLOOD_WAIT_90', 420, { errorCode: 429, retryAfterSeconds: 90 }],
  ])('classifies %s from the send call', async (message, code, expected) => {
    const h = harness();
    h.sendText.mockRejectedValue(rpc(message, code));
    await expect(h.publish()).resolves.toMatchObject({
      explicitRejected: true,
      ...expected,
    });
  });

  it.each([
    ['disconnect', new Error('Connection to dc 2 was lost')],
    ['server error', rpc('RPC_CALL_FAIL', 500)],
    ['duplicate random id', rpc('RANDOM_ID_DUPLICATE', 400)],
  ])('leaves a %s after the send started unknown', async (_name, failure) => {
    const h = harness();
    h.sendText.mockRejectedValue(failure);
    expect((await h.publish()).explicitRejected).toBeUndefined();
  });

  it('leaves a refusal after an accepted part unknown', async () => {
    const h = harness(['first', 'second']);
    h.sendText
      .mockResolvedValueOnce({ id: 1 })
      .mockRejectedValueOnce(rpc('CHAT_WRITE_FORBIDDEN', 403));
    expect((await h.publish()).explicitRejected).toBeUndefined();
  });

  it('counts a part as accepted even when its message ID is not mapped', async () => {
    const h = harness(['first', 'second']);
    h.sendText
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(rpc('CHAT_WRITE_FORBIDDEN', 403));
    expect((await h.publish()).explicitRejected).toBeUndefined();
  });

  it('distrusts a refusal from a sender that replaced the observed one', async () => {
    const answering = (...answers: [string, number][]) => ({
      addStateToQueue(state: {
        request: unknown;
        reject: (error: unknown) => void;
      }) {
        const [errorMessage, errorCode] = answers.shift()!;
        state.reject(
          RPCMessageToError(
            { errorMessage, errorCode } as never,
            state.request as never,
          ),
        );
      },
    });
    const h = harness();
    Object.assign(h.client, {
      _sender: answering(['RPC_CALL_FAIL', 500], ['USER_MIGRATE_2', 303]),
      _switchDC: jest.fn(() => {
        Object.assign(h.client, {
          _sender: answering(['CHAT_WRITE_FORBIDDEN', 403]),
        });
        return Promise.resolve();
      }),
      _connectedDeferred: { promise: Promise.resolve() },
      _requestRetries: 5,
      _log: { warn: jest.fn(), info: jest.fn() },
      getInputEntity: (peer: unknown) => Promise.resolve(peer),
    });
    h.sendText.mockImplementation((client: TelegramClient) =>
      invoke(
        client,
        new Api.messages.SendMessage({
          peer: new Api.InputPeerSelf(),
          message: 'x',
        }),
      ),
    );
    const error = await h.publish();
    expect(error.errorMessage).toBe('CHAT_WRITE_FORBIDDEN');
    expect(error.explicitRejected).toBeUndefined();
  }, 10_000);

  // Runs the installed library's own retry loop: it repeats a send by itself.
  it.each([
    ['after a server error', ['RPC_CALL_FAIL', 500], false],
    ['on the first attempt', null, true],
  ])(
    'trusts a refusal %s only when no attempt was uncertain',
    async (_name, first, definite) => {
      const answers = [
        ...(first ? [first as [string, number]] : []),
        ['CHAT_WRITE_FORBIDDEN', 403] as [string, number],
      ];
      const sender = {
        addStateToQueue(state: {
          request: unknown;
          reject: (error: unknown) => void;
        }) {
          const [message, code] = answers.shift()!;
          state.reject(
            RPCMessageToError(
              { errorMessage: message, errorCode: code } as never,
              state.request as never,
            ),
          );
        },
      };
      const h = harness();
      Object.assign(h.client, {
        _sender: sender,
        _connectedDeferred: { promise: Promise.resolve() },
        _requestRetries: 5,
        _log: { warn: jest.fn(), info: jest.fn() },
        getInputEntity: (peer: unknown) => Promise.resolve(peer),
        floodSleepThreshold: 60,
      });
      h.sendText.mockImplementation((client: TelegramClient) =>
        invoke(
          client,
          new Api.messages.SendMessage({
            peer: new Api.InputPeerSelf(),
            message: 'x',
          }),
        ),
      );
      const error = await h.publish();
      expect(error.errorMessage).toBe('CHAT_WRITE_FORBIDDEN');
      expect(Boolean(error.explicitRejected)).toBe(definite);
    },
    10_000,
  );

  it('observes a shared client once and ignores clients without a sender', () => {
    const addStateToQueue = jest.fn();
    const sender = { addStateToQueue };
    const client = { _sender: sender } as unknown as TelegramClient;
    watchTelegramSendAttempts(client);
    const observed = sender.addStateToQueue;
    watchTelegramSendAttempts(client);
    expect(sender.addStateToQueue).toBe(observed);
    expect(() => watchTelegramSendAttempts({} as TelegramClient)).not.toThrow();
  });
});

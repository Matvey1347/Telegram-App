import { Api, type TelegramClient } from 'telegram';
import { sendFile, CustomFile } from 'telegram/client/uploads';
import { invoke } from 'telegram/client/users';
import { RPCMessageToError } from 'telegram/errors';
import { publishTelegramPost } from './telegram-mtproto-publish-post';

type State = {
  request: { className: string };
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
};

/** The installed library's own request loop and upload over a fake connection. */
function harness(
  answer: (state: State) => void,
  savePart = () => Promise.reject(new Error('disconnected while uploading')),
) {
  const requests: string[] = [];
  const sender = {
    addStateToQueue(state: State) {
      requests.push(state.request.className);
      answer(state);
    },
  };
  const client = {
    _sender: sender,
    _connectedDeferred: { promise: Promise.resolve() },
    _requestRetries: 5,
    _log: { warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
    floodSleepThreshold: 60,
    session: { dcId: 2, processEntities: jest.fn() },
    _entityCache: { add: jest.fn() },
    _media: { opts: { upload: { maxSessions: 1, maxWindow: 1 } }, savePart },
    _sanitizeParseMode: () => ({
      parse: (text: string) => [text, []],
      unparse: (text: string) => text,
    }),
    parseMode: undefined,
    _getResponseMessage: () => ({ id: 7 }),
    getInputEntity: () => Promise.resolve(new Api.InputPeerSelf()),
    getEntity: () => Promise.resolve({}),
    buildReplyMarkup: () => undefined,
    invoke(request: never) {
      return invoke(this as never, request);
    },
    sendFile(entity: never, params: never) {
      return sendFile(this as never, entity, params);
    },
  };
  const publish = (imageUrls: string[], textHtmlParts = ['Hello']) => {
    const beforePublish = jest.fn();
    const result = publishTelegramPost(
      {
        create: () => Promise.resolve(client as never),
        close: () => Promise.resolve(),
        resolve: jest.fn(),
        parse: (text) => ({ text, entities: [] }),
        downloadImage: () =>
          Promise.resolve(new CustomFile('a.jpg', 3, '', Buffer.from('img'))),
        sendText: async (target: TelegramClient, _entity, message) => {
          await target.invoke(
            new Api.messages.SendMessage({
              peer: new Api.InputPeerSelf(),
              message,
            }),
          );
          return { id: 1 };
        },
        serialize: jest.fn(),
      },
      {
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
        channelRef: '@fixture',
        html: 'Hello',
        textHtmlParts,
        imageUrls,
        handOver: { beforePublish },
      },
    ).then(
      (): Record<string, unknown> => ({}),
      (error: unknown) => error as Record<string, unknown>,
    );
    return { result, beforePublish };
  };
  return { client, requests, publish };
}
const reject = (state: State, errorMessage: string, errorCode: number) =>
  state.reject(
    RPCMessageToError(
      { errorMessage, errorCode } as never,
      state.request as never,
    ),
  );

describe('a post another sender can still take', () => {
  it.each([[['a.jpg']], [['a.jpg', 'b.jpg']]])(
    'treats a failed upload of %j as a definite non-send',
    async (images) => {
      const h = harness((state) => state.reject(new Error('disconnected')));
      const { result, beforePublish } = h.publish(images);
      const error = await result;
      expect(error.message).toBe('disconnected while uploading');
      expect(error).toMatchObject({ explicitRejected: true, notSent: true });
      expect(beforePublish).not.toHaveBeenCalled();
      expect(
        h.requests.filter((name) => /Send(Multi)?Media/.test(name)),
      ).toEqual([]);
    },
  );

  it('starts the send only after the upload', async () => {
    const seen: number[] = [];
    let publish: ReturnType<ReturnType<typeof harness>['publish']>;
    const h = harness((state) => state.resolve({}), (() => {
      seen.push(publish.beforePublish.mock.calls.length);
      return Promise.resolve();
    }) as never);
    publish = h.publish(['a.jpg']);
    await expect(publish.result).resolves.toEqual({});
    expect(seen).toEqual([0]);
    expect(publish.beforePublish).toHaveBeenCalledTimes(1);
    expect(h.requests).toEqual(['messages.SendMedia']);
  });

  it('refuses a short flood wait at once and leaves the shared client as it was', async () => {
    const h = harness((state) => reject(state, 'FLOOD_WAIT_40', 420));
    const { result, beforePublish } = h.publish([]);
    await expect(result).resolves.toMatchObject({
      explicitRejected: true,
      errorCode: 429,
      retryAfterSeconds: 40,
    });
    expect(h.requests).toHaveLength(1);
    expect(beforePublish).toHaveBeenCalledTimes(1);
    expect(h.client.floodSleepThreshold).toBe(60);
  });

  it('waits out a short flood once a part is accepted', async () => {
    let sent = 0;
    const h = harness((state) => {
      sent += 1;
      if (sent === 2) reject(state, 'FLOOD_WAIT_1', 420);
      else state.resolve({});
    });
    await expect(h.publish([], ['first', 'second']).result).resolves.toEqual(
      {},
    );
    expect(h.requests).toHaveLength(3);
  });

  it('keeps a connection lost during the publishing request unknown', async () => {
    const h = harness((state) => state.reject(new Error('disconnected')));
    const error = await h.publish([]).result;
    expect(error.explicitRejected).toBeUndefined();
  });
});

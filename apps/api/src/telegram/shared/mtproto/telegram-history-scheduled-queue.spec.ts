import { Api } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoPublicationTransport } from './telegram-mtproto-publication-transport';

const channelId = returnBigInt(512);
const peer = new Api.InputPeerChannel({
  channelId,
  accessHash: returnBigInt(1),
});
const queued = new Api.Message({
  id: 102,
  peerId: new Api.PeerChannel({ channelId }),
  date: 1_767_261_631,
  message: 'Queued',
});

function read(input: { userId?: number; rights?: boolean; count?: number }) {
  const invoke = jest.fn((request: unknown) =>
    Promise.resolve(
      request instanceof Api.messages.GetScheduledHistory
        ? { messages: [queued], count: input.count ?? 1 }
        : { messages: [] },
    ),
  );
  const resolveStoredChannel = jest.fn().mockResolvedValue({
    peer,
    entity: peer,
    channel: {
      isCreator: false,
      adminRights: { postMessages: input.rights ?? true },
    },
  });
  const user = new Api.User({ id: returnBigInt(input.userId ?? 41) });
  const createClient = jest.fn().mockResolvedValue({
    getMe: jest.fn().mockResolvedValue(user),
    invoke,
  });
  const transport = new TelegramMtprotoPublicationTransport({
    createClient,
    closeClient: jest.fn(),
    resolveStoredChannel,
    getChannelMessagesFromCutoff: jest.fn(
      (_c, _e, params: { onComplete(complete: boolean): void }) => {
        params.onComplete(true);
        return Promise.resolve([]);
      },
    ),
    toTelegramDate: (timestamp: number) => new Date(timestamp * 1000),
    telegramMetadataTimeoutMs: 10_000,
    withTimeout: <T>(promise: Promise<T>) => promise,
  } as never);
  const result = transport.getManagedPostMessages({
    apiId: '1',
    apiHash: 'fake',
    session: 'fake',
    channel: { username: null, telegramChatId: '512' },
    publishedMessageIds: [],
    scheduledMessageIds: ['101'],
    recentPublishedFrom: new Date(0),
    scheduledQueueSender: '41',
  });
  return { result, resolveStoredChannel, createClient, invoke };
}

// A separate queue read resolved the private channel again on a new connection
// and ran out of its dialog-scan deadline on production.
it('reads the whole scheduled queue on the connection that already resolved the channel', async () => {
  const { result, resolveStoredChannel, createClient } = read({});

  await expect(result).resolves.toMatchObject({
    scheduledQueue: [{ id: '102', text: 'Queued' }],
  });
  expect(createClient).toHaveBeenCalledTimes(1);
  expect(resolveStoredChannel.mock.calls).toEqual([
    [expect.anything(), expect.anything(), true],
  ]);
});

it.each([
  ['another account', { userId: 42 }, 'original Telegram account'],
  ['no posting rights', { rights: false }, 'posting rights'],
  ['a partial queue', { count: 2 }, 'complete scheduled queue'],
])('refuses the queue for %s', async (_, input, message) => {
  await expect(read(input).result).rejects.toThrow(message);
});

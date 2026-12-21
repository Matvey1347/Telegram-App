import { Api } from 'telegram';
import { BinaryReader } from 'telegram/extensions';
import { returnBigInt } from 'telegram/Helpers';
import { TelegramMtprotoPublicationTransport } from './telegram-mtproto-publication-transport';

it('deletes only the expired scheduled ID and verifies the published copy on the original connection', async () => {
  const channelId = returnBigInt(512);
  const peer = new Api.InputPeerChannel({
    channelId,
    accessHash: returnBigInt(1),
  });
  const peerId = new Api.PeerChannel({ channelId });
  const scheduledAt = new Date('2026-01-01T10:00:00Z');
  const date = scheduledAt.getTime() / 1000;
  const scheduled = new Api.Message({
    id: 101,
    peerId,
    date,
    message: 'Caption',
  });
  const published = new Api.Message({
    id: 907,
    peerId,
    date: date + 31,
    message: 'Caption',
  });
  const steps: string[] = [];
  let queued = true;
  const remote = {
    getMe: async () => new Api.User({ id: returnBigInt(41), self: true }),
    getMessages: jest.fn().mockImplementation(async (_entity, { ids }) => {
      expect(ids).toEqual([907]);
      steps.push('published');
      return [published];
    }),
    invoke: jest.fn().mockImplementation(async (request: unknown) => {
      if (request instanceof Api.messages.GetScheduledHistory) {
        steps.push('queue');
        return new Api.messages.Messages({
          messages: queued ? [scheduled] : [],
          topics: [],
          users: [],
          chats: [],
        });
      }
      expect(request).toBeInstanceOf(Api.messages.DeleteScheduledMessages);
      expect(request).toMatchObject({ peer, id: [101] });
      steps.push('delete');
      queued = false;
      const response = new Api.UpdateShort({
        update: new Api.UpdateDeleteScheduledMessages({
          peer: peerId,
          messages: [101],
        }),
        date: date + 3600,
      });
      return new BinaryReader(response.getBytes()).tgReadObject();
    }),
  };
  const createClient = jest.fn().mockResolvedValue(remote);
  const transport = new TelegramMtprotoPublicationTransport({
    createClient,
    closeClient: jest.fn().mockResolvedValue(undefined),
    resolveStoredChannel: jest
      .fn()
      .mockResolvedValue({ peer, entity: peer, channel: { isCreator: true } }),
    toTelegramDate: (timestamp: number) => new Date(timestamp * 1000),
  } as never);

  await transport.deleteScheduledPost({
    apiId: '1',
    apiHash: 'fake',
    session: 'fake',
    channel: { username: null, telegramChatId: '512' },
    messageIds: ['101'],
    verifyBeforeDelete: (queue) =>
      expect(queue).toEqual([
        expect.objectContaining({ id: '101', date: scheduledAt.toISOString() }),
      ]),
    operatorWithdrawal: {
      telegramUserId: '41',
      expiredDuplicate: {
        scheduledAt,
        publishedId: '907',
        verifyPublished: (message) =>
          expect(message).toMatchObject({ id: '907', text: 'Caption' }),
      },
      markDispatching: async () => {
        steps.push('journal-dispatch');
      },
      recordNotDispatched: async () => {
        throw new Error('unexpected rollback');
      },
      recordDeletionAck: async () => {
        steps.push('journal-ack');
      },
    },
  });
  expect(createClient).toHaveBeenCalledTimes(1);
  expect(steps).toEqual([
    'published',
    'queue',
    'journal-dispatch',
    'delete',
    'journal-ack',
    'queue',
    'published',
  ]);
});

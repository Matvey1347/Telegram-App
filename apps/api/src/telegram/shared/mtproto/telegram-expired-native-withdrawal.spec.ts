import { telegramCaptionIdentity } from '../markup/telegram-caption-identity';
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

it('binds ordinary photo identity and UTF-16 caption entities to the published evidence', async () => {
  const channelId = returnBigInt(512);
  const peer = new Api.InputPeerChannel({
    channelId,
    accessHash: returnBigInt(1),
  });
  const peerId = new Api.PeerChannel({ channelId });
  const photo = (id: number) =>
    new Api.MessageMediaPhoto({
      photo: new Api.Photo({
        id: returnBigInt(id),
        accessHash: returnBigInt(7),
        fileReference: Buffer.from([1]),
        date: 1,
        sizes: [],
        dcId: 1,
      }),
    });
  const message = (
    media: Api.TypeMessageMedia,
    offset: number,
    hashtag = false,
  ) =>
    new Api.Message({
      id: 907,
      peerId,
      date: 1,
      message: '🚁 Caption #topic',
      media,
      entities: [
        new Api.MessageEntityTextUrl({
          offset,
          length: 7,
          url: 'https://example.invalid',
        }),
        ...(hashtag
          ? [new Api.MessageEntityHashtag({ offset: 11, length: 6 })]
          : []),
      ],
    });
  const getMessages = jest
    .fn()
    .mockResolvedValueOnce([message(photo(10), 3)])
    .mockResolvedValueOnce([message(photo(10), 2)])
    .mockResolvedValueOnce([message(photo(11), 3)])
    .mockResolvedValueOnce([message(photo(10), 3, true)])
    .mockResolvedValueOnce([message(new Api.MessageMediaDocument({}), 2)]);
  const transport = new TelegramMtprotoPublicationTransport({
    createClient: jest.fn().mockResolvedValue({ getMessages }),
    closeClient: jest.fn().mockResolvedValue(undefined),
    resolveStoredChannel: jest.fn().mockResolvedValue({ peer, entity: peer }),
    toTelegramDate: (timestamp: number) => new Date(timestamp * 1000),
  } as never);
  const read = () =>
    transport.getPublishedIdentity({
      apiId: '1',
      apiHash: 'fake',
      session: 'fake',
      messageId: '907',
      channel: { telegramChatId: '512', username: null },
    });
  const original = await read();
  expect(original.cancellationIdentity).toMatch(/^[a-f0-9]{64}$/);
  const alteredOffset = await read();
  const alteredPhoto = await read();
  const alteredHashtag = await read();
  expect(alteredHashtag.html).toBe(original.html);
  for (const altered of [alteredOffset, alteredPhoto, alteredHashtag]) {
    expect(altered.cancellationIdentity).not.toBe(
      original.cancellationIdentity,
    );
    expect(altered.cancellationContentIdentity).not.toBe(
      original.cancellationContentIdentity,
    );
  }
  await expect(read()).rejects.toThrow('no supported exact identity');
});

it.each([false, true])(
  'reports whether the exact published copy carries a keyboard (%s)',
  async (hasReplyMarkup) => {
    const channelId = returnBigInt(512);
    const peer = new Api.InputPeerChannel({
      channelId,
      accessHash: returnBigInt(1),
    });
    const message = new Api.Message({
      id: 907,
      peerId: new Api.PeerChannel({ channelId }),
      date: 1_767_261_631,
      message: 'Caption',
      entities: [
        new Api.MessageEntityTextUrl({
          offset: 0,
          length: 7,
          url: 'https://example.test/offer',
        }),
      ],
      ...(hasReplyMarkup
        ? {
            replyMarkup: new Api.ReplyInlineMarkup({
              rows: [
                new Api.KeyboardButtonRow({
                  buttons: [
                    new Api.KeyboardButtonUrl({
                      text: 'Open',
                      url: 'https://example.test',
                    }),
                  ],
                }),
              ],
            }),
          }
        : {}),
    });
    const transport = new TelegramMtprotoPublicationTransport({
      createClient: async () => ({ getMessages: async () => [message] }),
      closeClient: async () => undefined,
      resolveStoredChannel: async () => ({ peer, entity: peer }),
      toTelegramDate: (timestamp: number) => new Date(timestamp * 1000),
    } as never);

    await expect(
      transport.getPublishedIdentity({
        apiId: '1',
        apiHash: 'fake',
        session: 'fake',
        channel: { username: null, telegramChatId: '512' },
        messageId: '907',
      }),
    ).resolves.toMatchObject({
      id: '907',
      hasReplyMarkup,
      captionIdentity: telegramCaptionIdentity('Caption', message.entities!),
    });
  },
);

it.each([
  [1, true],
  [2, false],
])(
  'searches the channel by content and reports a partial result (total %i)',
  async (total, complete) => {
    const channelId = returnBigInt(512);
    const peer = new Api.InputPeerChannel({
      channelId,
      accessHash: returnBigInt(1),
    });
    const message = new Api.Message({
      id: 12,
      peerId: new Api.PeerChannel({ channelId }),
      date: 1_767_261_631,
      message: 'Fixture caption',
    });
    const getMessages = jest
      .fn()
      .mockResolvedValue(Object.assign([message], { total }));
    const transport = new TelegramMtprotoPublicationTransport({
      createClient: async () => ({ getMessages }),
      closeClient: async () => undefined,
      resolveStoredChannel: async () => ({ peer, entity: peer }),
      toTelegramDate: (timestamp: number) => new Date(timestamp * 1000),
    } as never);

    await expect(
      transport.searchPublishedMessages({
        apiId: '1',
        apiHash: 'fake',
        session: 'fake',
        channel: { username: null, telegramChatId: '512' },
        query: 'fixture caption',
      }),
    ).resolves.toMatchObject({
      complete,
      messages: [{ id: '12', text: 'Fixture caption' }],
    });
    // No date or ID bound: age must not hide a copy.
    expect(getMessages).toHaveBeenCalledWith(peer, {
      search: 'fixture caption',
      limit: 500,
    });
  },
);

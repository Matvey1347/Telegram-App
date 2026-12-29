import { readMissingFutureEvidence } from './telegram-missing-future-evidence';

it('reads the original queue before exact lookup and complete history', async () => {
  const calls: string[] = [];
  const mtproto = {
    getScheduledHistory: jest.fn(() => {
      calls.push('queue');
      return Promise.resolve([]);
    }),
    getScheduledMessagesByIds: jest.fn(() => {
      calls.push('exact');
      return Promise.resolve([]);
    }),
    getManagedPostMessages: jest.fn(() => {
      calls.push('history');
      return Promise.resolve({
        scheduledLookupComplete: true,
        recentPublishedComplete: true,
        scheduled: [],
        recentPublished: [],
        scheduledQueue: [],
      });
    }),
  };
  await expect(
    readMissingFutureEvidence(mtproto as never, {} as never, {
      senderTelegramUserId: '42',
      scheduledIds: ['123'],
      createdAt: new Date('2026-01-01'),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).resolves.toBeUndefined();
  expect(calls).toEqual(['queue', 'exact', 'history']);
  expect(mtproto.getScheduledMessagesByIds).toHaveBeenCalledWith(
    expect.objectContaining({
      messageIds: ['123'],
      requireCompleteResponse: true,
    }),
  );
  expect(mtproto.getScheduledHistory).toHaveBeenCalledWith(
    expect.objectContaining({ expectedTelegramUserId: '42' }),
  );
  expect(mtproto.getManagedPostMessages).toHaveBeenCalledWith(
    expect.objectContaining({ scheduledMessageIds: ['123'] }),
  );
});

it('refuses unattributed history even if its content differs from the original', async () => {
  const mtproto = {
    getScheduledHistory: jest.fn().mockResolvedValue([]),
    getScheduledMessagesByIds: jest.fn().mockResolvedValue([]),
    getManagedPostMessages: jest.fn().mockResolvedValue({
      scheduledLookupComplete: true,
      recentPublishedComplete: true,
      scheduledQueue: [],
      scheduled: [],
      recentPublished: [{ id: '10', text: '', hasMedia: true }],
    }),
  };
  await expect(
    readMissingFutureEvidence(mtproto as never, {} as never, {
      senderTelegramUserId: '42',
      scheduledIds: ['123'],
      createdAt: new Date('2026-01-01'),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).rejects.toThrow('Telegram absence could not be established.');
});

it('refuses unrelated-looking queued content that could be a moved edited post', async () => {
  const mtproto = {
    getScheduledHistory: jest.fn().mockResolvedValue([
      {
        id: '99',
        text: 'Different text',
        hasMedia: false,
        date: new Date().toISOString(),
      },
    ]),
    getScheduledMessagesByIds: jest.fn().mockResolvedValue([]),
    getManagedPostMessages: jest.fn().mockResolvedValue({
      scheduledLookupComplete: true,
      recentPublishedComplete: true,
      scheduledQueue: [],
      scheduled: [],
      recentPublished: [],
    }),
  };
  await expect(
    readMissingFutureEvidence(mtproto as never, {} as never, {
      senderTelegramUserId: '42',
      scheduledIds: ['123'],
      createdAt: new Date('2026-01-01'),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).rejects.toThrow('Telegram absence could not be established.');
});

it('refuses a sender queue containing a message with an unknown date', async () => {
  const mtproto = {
    getScheduledHistory: jest
      .fn()
      .mockResolvedValue([{ id: '9', text: '', hasMedia: false, date: null }]),
    getScheduledMessagesByIds: jest.fn().mockResolvedValue([]),
    getManagedPostMessages: jest.fn().mockResolvedValue({
      scheduledLookupComplete: true,
      recentPublishedComplete: true,
      scheduledQueue: [],
      scheduled: [],
      recentPublished: [],
    }),
  };
  await expect(
    readMissingFutureEvidence(mtproto as never, {} as never, {
      senderTelegramUserId: '42',
      scheduledIds: ['123'],
      createdAt: new Date('2026-01-01'),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).rejects.toThrow('Telegram absence could not be established.');
});

it.each([
  ['incomplete exact lookup', { scheduledLookupComplete: false }],
  ['incomplete history', { recentPublishedComplete: false }],
  ['missing sender queue', { scheduledQueue: undefined }],
  ['malformed sender queue', { scheduledQueue: {} }],
  [
    'exact ID still present',
    { scheduled: [{ id: '123', text: '', hasMedia: false }] },
  ],
  [
    'matching published content',
    { recentPublished: [{ id: '9', text: 'Example post', hasMedia: false }] },
  ],
  [
    'matching queued content',
    { scheduledQueue: [{ id: '8', text: 'Example post', hasMedia: false }] },
  ],
  [
    'captionless media in history',
    { recentPublished: [{ id: '10', text: '', hasMedia: true }] },
  ],
])('refuses %s', async (_label, override) => {
  const mtproto = {
    getScheduledHistory: jest.fn().mockResolvedValue([]),
    getScheduledMessagesByIds: jest.fn().mockResolvedValue([]),
    getManagedPostMessages: jest.fn().mockResolvedValue({
      scheduledLookupComplete: true,
      recentPublishedComplete: true,
      scheduled: [],
      recentPublished: [],
      scheduledQueue: [],
      ...override,
    }),
  };
  await expect(
    readMissingFutureEvidence(mtproto as never, {} as never, {
      senderTelegramUserId: '42',
      scheduledIds: ['123'],
      createdAt: new Date('2026-01-01'),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).rejects.toThrow('Telegram absence could not be established.');
});

it('refuses an exact lookup that found the scheduled message even without a date', async () => {
  const mtproto = {
    getScheduledHistory: jest.fn().mockResolvedValue([]),
    getScheduledMessagesByIds: jest
      .fn()
      .mockResolvedValue([{ id: '123', date: null }]),
    getManagedPostMessages: jest.fn().mockResolvedValue({
      scheduledLookupComplete: true,
      recentPublishedComplete: true,
      scheduled: [],
      recentPublished: [],
      scheduledQueue: [],
    }),
  };
  await expect(
    readMissingFutureEvidence(mtproto as never, {} as never, {
      senderTelegramUserId: '42',
      scheduledIds: ['123'],
      createdAt: new Date('2026-01-01'),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).rejects.toThrow('Telegram absence could not be established.');
});

it('refuses an ID that the exact lookup cannot safely represent', async () => {
  const mtproto = {
    getScheduledHistory: jest.fn().mockResolvedValue([]),
    getScheduledMessagesByIds: jest.fn().mockResolvedValue([]),
    getManagedPostMessages: jest.fn().mockResolvedValue({
      scheduledLookupComplete: true,
      recentPublishedComplete: true,
      scheduled: [],
      recentPublished: [],
      scheduledQueue: [],
    }),
  };
  await expect(
    readMissingFutureEvidence(mtproto as never, {} as never, {
      senderTelegramUserId: '42',
      scheduledIds: ['9007199254740993'],
      createdAt: new Date('2026-01-01'),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).rejects.toThrow('Telegram absence could not be established.');
});

it('does not use a future creation time as a complete history cutoff', async () => {
  const mtproto = {
    getScheduledHistory: jest.fn().mockResolvedValue([]),
    getScheduledMessagesByIds: jest.fn().mockResolvedValue([]),
    getManagedPostMessages: jest.fn().mockResolvedValue({
      scheduledLookupComplete: true,
      recentPublishedComplete: true,
      scheduledQueue: [],
      scheduled: [],
      recentPublished: [],
    }),
  };
  await expect(
    readMissingFutureEvidence(mtproto as never, {} as never, {
      senderTelegramUserId: '42',
      scheduledIds: ['123'],
      createdAt: new Date(Date.now() + 30000),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).rejects.toThrow('Telegram absence could not be established.');
});

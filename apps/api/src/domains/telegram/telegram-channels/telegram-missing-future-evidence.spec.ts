import { readMissingFutureEvidence } from './telegram-missing-future-evidence';

it('reads the original queue before exact lookup and complete history', async () => {
  const calls: string[] = [];
  const mtproto = {
    getScheduledHistory: jest.fn(async () => {
      calls.push('queue');
      return [];
    }),
    getManagedPostMessages: jest.fn(async () => {
      calls.push('history');
      return {
        scheduledLookupComplete: true,
        recentPublishedComplete: true,
        scheduled: [],
        recentPublished: [],
        scheduledQueue: [],
      };
    }),
  };
  await expect(
    readMissingFutureEvidence(mtproto as never, {} as never, {
      senderTelegramUserId: '42',
      scheduledIds: ['123'],
      text: 'Example post',
      createdAt: new Date('2026-01-01'),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).resolves.toBeUndefined();
  expect(calls).toEqual(['queue', 'history']);
  expect(mtproto.getScheduledHistory).toHaveBeenCalledWith(
    expect.objectContaining({ expectedTelegramUserId: '42' }),
  );
  expect(mtproto.getManagedPostMessages).toHaveBeenCalledWith(
    expect.objectContaining({ scheduledMessageIds: ['123'] }),
  );
});

it.each([
  ['incomplete exact lookup', { scheduledLookupComplete: false }],
  ['incomplete history', { recentPublishedComplete: false }],
  ['missing sender queue', { scheduledQueue: undefined }],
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
      text: 'Example post',
      createdAt: new Date('2026-01-01'),
      scheduledAt: new Date(Date.now() + 60000),
    }),
  ).rejects.toThrow('Telegram absence could not be established.');
});

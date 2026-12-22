import { Logger } from '@nestjs/common';
import { readMissingDuplicateEvidence } from './telegram-missing-native-duplicate-evidence';

it.each([
  ['FLOOD_WAIT_X', 'FLOOD_WAIT_X'],
  ['request for +000 with private details', 'Error'],
])(
  'logs which Telegram read failed, never raw text (%s)',
  async (errorMessage, logged) => {
    const warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    const ok = () => Promise.resolve({});
    const mtproto = {
      getPublishedIdentity: ok,
      getManagedPostMessages: ok,
      searchPublishedMessages: () =>
        Promise.reject(
          Object.assign(new Error('request with private details'), {
            errorMessage,
          }),
        ),
    };

    await expect(
      readMissingDuplicateEvidence(mtproto as never, {} as never, {
        senderTelegramUserId: '1',
        scheduledId: '2',
        publishedId: '3',
        text: 'Words to search',
        captionIdentity: 'x',
        historyFrom: new Date(),
      }),
    ).rejects.toThrow('Complete Telegram evidence could not be read.');

    expect(warn.mock.calls).toEqual([
      [
        `Missing duplicate evidence read failed: search (${logged})`,
        'TelegramMissingNativeDuplicate',
      ],
    ]);
    warn.mockRestore();
  },
);

const read = (getManagedPostMessages: jest.Mock) =>
  readMissingDuplicateEvidence(
    {
      getPublishedIdentity: () => Promise.resolve({}),
      searchPublishedMessages: () => Promise.resolve({ complete: true }),
      getManagedPostMessages,
    } as never,
    {} as never,
    {
      senderTelegramUserId: '1',
      scheduledId: '2',
      publishedId: '3',
      text: 'Words to search',
      captionIdentity: 'x',
      historyFrom: new Date(),
    },
  );

it('asks the history read for the queue and refuses an answer without it', async () => {
  const history = jest.fn().mockResolvedValue({
    scheduledLookupComplete: true,
    recentPublishedComplete: true,
    scheduled: [],
    recentPublished: [],
  });

  await expect(read(history)).rejects.toThrow(
    'Telegram evidence is incomplete.',
  );
  expect(history).toHaveBeenCalledWith(
    expect.objectContaining({ scheduledQueueSender: '1' }),
  );
});

it.each([
  [
    'Telegram channel dialogs timed out after 20000ms',
    'TIMEOUT: Telegram channel dialogs',
  ],
  [
    'Telegram published-copy search transport cleanup (session remains owned) timed out after 5000ms',
    'TIMEOUT: Telegram published-copy search transport cleanup (session remains owned)',
  ],
  // Digits after our label are still remote text, such as a phone number.
  [
    'Telegram channel dialogs timed out after 380501234567ms',
    'TIMEOUT: Telegram channel dialogs',
  ],
  ['request for +000 timed out after 5ms', 'TIMEOUT'],
  // Remote text shaped like our own deadline must not reach the log.
  ['Telegram user John Smith timed out after 5ms', 'TIMEOUT'],
])('names which of our deadlines expired (%s)', async (message, logged) => {
  const warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);

  await expect(
    read(jest.fn().mockRejectedValue(new Error(message))),
  ).rejects.toThrow('Complete Telegram evidence could not be read.');

  expect(warn.mock.calls).toEqual([
    [
      `Missing duplicate evidence read failed: history and scheduled queue (${logged})`,
      'TelegramMissingNativeDuplicate',
    ],
  ]);
  warn.mockRestore();
});

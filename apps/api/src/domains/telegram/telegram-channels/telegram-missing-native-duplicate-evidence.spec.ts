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
      getScheduledHistory: ok,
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

it('gives the scheduled queue more time than a metadata read and names a timeout', async () => {
  const warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  const ok = () => Promise.resolve({});
  const getScheduledHistory = jest
    .fn()
    .mockRejectedValue(
      new Error('Telegram scheduled-history lookup timed out after 60000ms'),
    );
  const mtproto = {
    getPublishedIdentity: ok,
    getManagedPostMessages: ok,
    searchPublishedMessages: ok,
    getScheduledHistory,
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

  expect(getScheduledHistory).toHaveBeenCalledWith(
    expect.objectContaining({ timeoutMs: 60_000 }),
  );
  expect(warn).toHaveBeenCalledWith(
    'Missing duplicate evidence read failed: scheduled queue (TIMEOUT)',
    'TelegramMissingNativeDuplicate',
  );
  warn.mockRestore();
});

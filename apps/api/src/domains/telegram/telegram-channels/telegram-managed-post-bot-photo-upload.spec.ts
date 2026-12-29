import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.client';
import {
  fetchPublicMedia,
  PublicFetchError,
} from '@api/telegram/shared/core/public-http-fetch';
import { sendBotPhotoWithUpload } from './telegram-managed-post-bot-photo-upload';
import {
  TelegramManagedPostSendJournalService,
  managedPostSendPayloadHash,
} from './telegram-managed-post-send-journal.service';

jest.mock('@api/telegram/shared/core/public-http-fetch', () => ({
  ...jest.requireActual('@api/telegram/shared/core/public-http-fetch'),
  fetchPublicMedia: jest.fn(),
}));
const download = jest.mocked(fetchPublicMedia);

const answer = (status: number, body = 'jpeg') => ({
  status,
  headers: {},
  body: Buffer.from(body),
});

/** One post sent through the real send journal over an in-memory operation row. */
function setup() {
  let row: any;
  const operation = {
    createMany: jest.fn(async ({ data }) => {
      row ??= { id: 'operation', status: 'READY', messageIds: [], attemptCount: 0, ...data[0] };
    }),
    findUniqueOrThrow: jest.fn(async () => ({ ...row })),
    updateMany: jest.fn(async ({ where, data }) => {
      const eligible =
        typeof where.status === 'string'
          ? row.status === where.status
          : where.status.in.includes(row.status);
      if (row.attemptCount < (where.attemptCount?.gte ?? 0)) return { count: 0 };
      if (!eligible || (row.retryAt && row.retryAt > new Date() && where.OR)) return { count: 0 };
      const { attemptCount, ...rest } = data;
      Object.assign(row, rest);
      if (attemptCount?.increment) row.attemptCount += attemptCount.increment;
      return { count: 1 };
    }),
    findMany: jest.fn(async () => (row ? [row] : [])),
  };
  const journal = new TelegramManagedPostSendJournalService({
    telegramManagedPost: { findFirst: jest.fn().mockResolvedValue({ id: 'post' }) },
    telegramManagedPostSendOperation: operation,
  } as never);
  const body = { chat_id: '-100123', photo: 'https://example.com/card.jpg' };
  const send = jest.fn(async (): Promise<string[]> => {
    throw new TelegramBotApiError(
      'Bad Request: failed to get HTTP URL content',
      'PERMANENT',
      { explicitRejected: true, errorCode: 400 },
    );
  });
  const upload = jest.fn(async () => ['9040']);
  const beforeUpload = jest.fn(async () => undefined as void);
  const run = () =>
    journal.runOperation(
      {
        postId: 'post',
        workspaceId: 'workspace',
        channelId: 'channel',
        sourceType: 'BOT',
        sourceId: 'bot',
        ordinal: 0,
        payloadHash: managedPostSendPayloadHash(body),
      },
      () => sendBotPhotoWithUpload(body, send, upload, beforeUpload),
      (ids: string[]) => ids,
    );
  return { run, upload, beforeUpload, current: () => row };
}

describe('photo upload in the send journal', () => {
  beforeEach(() => download.mockReset());

  it.each([
    ['a server error', () => download.mockResolvedValueOnce(answer(503, 'busy'))],
    ['a timeout', () => download.mockRejectedValueOnce(new PublicFetchError('TIMEOUT'))],
    ['a network failure', () => download.mockRejectedValueOnce(new Error('ENOTFOUND'))],
  ])('retries after %s and publishes the photo once', async (_, fail) => {
    const { run, upload, current } = setup();
    fail();
    await expect(run()).rejects.toThrow();
    expect(current()).toMatchObject({ status: 'REJECTED', errorCode: 408 });
    expect(upload).not.toHaveBeenCalled();

    download.mockResolvedValue(answer(200));
    await expect(run()).resolves.toEqual(['9040']);
    await expect(run()).resolves.toEqual(['9040']);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('stays retryable when the claim ended during the download', async () => {
    const { run, upload, beforeUpload, current } = setup();
    download.mockResolvedValue(answer(200));
    beforeUpload.mockRejectedValueOnce(new Error('delivery deadline passed'));
    await expect(run()).rejects.toThrow();
    expect(current()).toMatchObject({ status: 'REJECTED', errorCode: 408 });
    expect(upload).not.toHaveBeenCalled();
    await expect(run()).resolves.toEqual(['9040']);
  });

  it.each([
    ['gone', () => download.mockResolvedValue(answer(404))],
    ['too large', () => download.mockRejectedValue(new PublicFetchError('TOO_LARGE'))],
  ])('stops at once when the photo is %s', async (_, fail) => {
    const { run, upload, current } = setup();
    fail();
    await expect(run()).rejects.toThrow();
    expect(current()).toMatchObject({ status: 'BLOCKED', errorCode: 400 });
    expect(upload).not.toHaveBeenCalled();
  });

  it('never repeats an upload whose answer was lost', async () => {
    const { run, upload, current } = setup();
    download.mockResolvedValue(answer(200));
    upload.mockRejectedValue(new Error('response lost'));
    await expect(run()).rejects.toThrow('response lost');
    expect(current().status).toBe('UNKNOWN');
    await expect(run()).rejects.toThrow();
    expect(upload).toHaveBeenCalledTimes(1);
  });
});

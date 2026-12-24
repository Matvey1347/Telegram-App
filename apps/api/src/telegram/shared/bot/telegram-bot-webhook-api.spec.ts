import { TelegramBotApiClient } from './telegram-bot-api.client';

describe('Telegram Bot API webhook contract', () => {
  afterEach(() => jest.restoreAllMocks());

  const mockFetch = (result: unknown = true) =>
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ ok: true, result }))),
      );

  it('keeps webhook payloads, HTTP methods and the transport deadline', async () => {
    const deadlines = jest.spyOn(AbortSignal, 'timeout');
    const fetchMock = mockFetch();
    const client = new TelegramBotApiClient();
    await client.setWebhook(
      'test-token',
      'https://example.test/hook',
      'secret',
    );
    await client.setWebhook(
      'test-token',
      'https://example.test/hook',
      'secret',
      ['message'],
    );
    await client.deleteWebhook('test-token');
    await client.getWebhookInfo('test-token');
    await client.getUpdates('test-token', { offset: 7, timeout: 0 });

    expect(fetchMock.mock.calls.map(([url]) => (url as URL).href)).toEqual(
      [
        'setWebhook',
        'setWebhook',
        'deleteWebhook',
        'getWebhookInfo',
        'getUpdates',
      ].map((method) => `https://api.telegram.org/bottest-token/${method}`),
    );
    expect(
      fetchMock.mock.calls.map(([, init]) => [init?.method, init?.body]),
    ).toEqual([
      [
        'POST',
        '{"url":"https://example.test/hook","secret_token":"secret","drop_pending_updates":false}',
      ],
      [
        'POST',
        '{"url":"https://example.test/hook","secret_token":"secret","drop_pending_updates":false,"allowed_updates":["message"]}',
      ],
      ['POST', '{"drop_pending_updates":false}'],
      [undefined, undefined],
      ['POST', '{"offset":7,"timeout":0}'],
    ]);
    expect(deadlines.mock.calls.map(([ms]) => ms)).toEqual([
      15000, 15000, 15000, 15000, 15000,
    ]);
  });

  it('returns the Telegram result and keeps the facade error', async () => {
    const fetchMock = mockFetch({ url: 'https://example.test/hook' });
    const client = new TelegramBotApiClient();
    await expect(client.getWebhookInfo('test-token')).resolves.toEqual({
      url: 'https://example.test/hook',
    });
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: false,
          error_code: 429,
          description: 'Too Many Requests',
          parameters: { retry_after: 19 },
        }),
        { status: 429 },
      ),
    );
    await expect(client.deleteWebhook('test-token')).rejects.toMatchObject({
      kind: 'TRANSIENT',
      retryAfterSeconds: 19,
    });
  });
});

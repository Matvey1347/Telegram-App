import { TelegramBotApiClient } from './telegram-bot-api.client';

describe('Telegram Bot API profile contract', () => {
  afterEach(() => jest.restoreAllMocks());

  it('sends profile requests with the existing HTTP methods and payloads', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ ok: true, result: true })),
        ),
      );
    const client = new TelegramBotApiClient();
    await client.getUserProfilePhotos('test-token', '42');
    await client.setMyDescription('test-token', 'hello');
    expect(fetchMock.mock.calls[0][0]).toEqual(
      new URL(
        'https://api.telegram.org/bottest-token/getUserProfilePhotos?user_id=42&offset=0&limit=1',
      ),
    );
    expect(fetchMock.mock.calls[0][1]?.method).toBeUndefined();
    expect(fetchMock.mock.calls[1][0]).toEqual(
      new URL('https://api.telegram.org/bottest-token/setMyDescription'),
    );
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      body: '{"description":"hello"}',
    });
  });

  it('uploads the JPEG as the existing multipart profile photo', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ ok: true, result: true })),
        ),
      );
    await new TelegramBotApiClient().setMyProfilePhoto(
      'test-token',
      Buffer.from([1, 2, 3]),
    );
    const body = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api.telegram.org/bottest-token/setMyProfilePhoto',
    );
    expect(body.get('photo')).toBe(
      '{"type":"static","photo":"attach://profile_photo"}',
    );
    const file = body.get('profile_photo') as File;
    expect([
      file.name,
      file.type,
      ...new Uint8Array(await file.arrayBuffer()),
    ]).toEqual(['profile-photo.jpg', 'image/jpeg', 1, 2, 3]);
  });

  it('preserves Telegram errors and propagates transport timeouts', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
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
    const client = new TelegramBotApiClient();
    await expect(client.getMyName('test-token')).rejects.toMatchObject({
      kind: 'TRANSIENT',
      explicitRejected: true,
      retryAfterSeconds: 19,
    });
    const timeout = new DOMException('timeout', 'TimeoutError');
    fetchMock.mockRejectedValueOnce(timeout);
    await expect(client.setMyName('test-token', 'name')).rejects.toBe(timeout);
  });
});

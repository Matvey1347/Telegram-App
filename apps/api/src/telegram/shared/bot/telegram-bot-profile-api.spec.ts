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

  it('keeps identity and name request payloads and transport deadlines', async () => {
    const deadlines = jest.spyOn(AbortSignal, 'timeout');
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ ok: true, result: true })),
        ),
      );
    const client = new TelegramBotApiClient();
    await client.getMe('test-token');
    await client.getMyName('test-token');
    await client.getChat('test-token', '42');
    await client.setMyName('test-token', 'Example');
    await client.setMyProfilePhoto('test-token', Buffer.from([1]));
    expect(
      fetchMock.mock.calls.slice(0, 4).map(([url]) => (url as URL).pathname),
    ).toEqual([
      '/bottest-token/getMe',
      '/bottest-token/getMyName',
      '/bottest-token/getChat',
      '/bottest-token/setMyName',
    ]);
    expect(fetchMock.mock.calls[2][1]).toMatchObject({
      method: 'POST',
      body: '{"chat_id":"42"}',
    });
    expect(fetchMock.mock.calls[3][1]).toMatchObject({
      method: 'POST',
      body: '{"name":"Example"}',
    });
    expect(deadlines.mock.calls.map(([ms]) => ms)).toEqual([
      15000, 15000, 15000, 15000, 20000,
    ]);
    expect(
      fetchMock.mock.calls.every(
        ([, init]) => init?.signal instanceof AbortSignal,
      ),
    ).toBe(true);
  });

  it('validates public profile images and bounds the download', async () => {
    const deadlines = jest.spyOn(AbortSignal, 'timeout');
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    const client = new TelegramBotApiClient();
    expect(await client.downloadUsernameProfilePhoto('bad!')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    const html =
      '<meta property="og:image" content="https://cdn.telegram.org/photo.jpg">';
    fetchMock.mockResolvedValueOnce(new Response(html)).mockResolvedValueOnce(
      new Response(new Uint8Array([1, 2]), {
        headers: { 'content-type': 'image/jpeg' },
      }),
    );
    expect(await client.downloadUsernameProfilePhoto('@ExampleBot')).toEqual({
      bytes: Buffer.from([1, 2]),
      contentType: 'image/jpeg',
    });
    expect(fetchMock.mock.calls[0][0]).toBe('https://t.me/ExampleBot');
    expect(deadlines.mock.calls.map(([ms]) => ms)).toEqual([15000, 15000]);
    fetchMock
      .mockResolvedValueOnce(new Response(html))
      .mockResolvedValueOnce(new Response('no image'));
    expect(await client.downloadUsernameProfilePhoto('ExampleBot')).toBeNull();
    fetchMock.mockResolvedValueOnce(new Response(html)).mockResolvedValueOnce(
      new Response(new Uint8Array(5 * 1024 * 1024 + 1), {
        headers: { 'content-type': 'image/jpeg' },
      }),
    );
    expect(await client.downloadUsernameProfilePhoto('ExampleBot')).toBeNull();
  });
});

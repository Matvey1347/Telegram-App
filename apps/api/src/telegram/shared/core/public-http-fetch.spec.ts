import { EventEmitter } from 'node:events';
import { lookup } from 'node:dns/promises';
import * as http from 'node:http';
import * as https from 'node:https';
import {
  fetchPublicMedia,
  isPublicAddress,
  isUnsafeMediaUrl,
} from './public-http-fetch';

jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));
jest.mock('node:https', () => ({ request: jest.fn() }));
jest.mock('node:http', () => ({ request: jest.fn() }));

const PUBLIC = [{ address: '93.184.216.34', family: 4 }];
const options = { limitBytes: 1024 };

function reply(statusCode: number, location?: string) {
  return (_options: unknown, onResponse: (response: EventEmitter) => void) => {
    const response = Object.assign(new EventEmitter(), {
      statusCode,
      headers: { location, 'content-type': 'image/png' },
      destroy: jest.fn(),
    });
    return Object.assign(new EventEmitter(), {
      setTimeout: jest.fn(),
      end: () =>
        queueMicrotask(() => {
          onResponse(response);
          if (statusCode === 200) {
            response.emit('data', Buffer.alloc(300));
            response.emit('end');
          }
        }),
    });
  };
}

describe('fetchPublicMedia SSRF guard', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(lookup).mockResolvedValue(PUBLIC as never);
  });

  it.each([
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.10',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
  ])(
    'rejects the non-public address %s before any request',
    async (address) => {
      const literal = address.includes(':') ? `[${address}]` : address;
      await expect(
        fetchPublicMedia(`https://${literal}/a.png`, options),
      ).rejects.toMatchObject({ code: 'HOST_BLOCKED' });
      expect(https.request).not.toHaveBeenCalled();
    },
  );

  it('rejects a hostname that resolves to a private address', async () => {
    jest
      .mocked(lookup)
      .mockResolvedValue([{ address: '10.1.2.3', family: 4 }] as never);
    await expect(
      fetchPublicMedia('https://evil.example/a.png', options),
    ).rejects.toMatchObject({ code: 'HOST_BLOCKED' });
    expect(https.request).not.toHaveBeenCalled();
  });

  it('rejects a name with one public and one private answer', async () => {
    jest
      .mocked(lookup)
      .mockResolvedValue([
        ...PUBLIC,
        { address: '127.0.0.1', family: 4 },
      ] as never);
    await expect(
      fetchPublicMedia('https://mixed.example/a.png', options),
    ).rejects.toMatchObject({ code: 'HOST_BLOCKED' });
  });

  it('rejects credentials in the URL and plain HTTP unless allowed', async () => {
    await expect(
      fetchPublicMedia('https://user:pass@cdn.example/a.png', options),
    ).rejects.toMatchObject({ code: 'URL_INVALID' });
    await expect(
      fetchPublicMedia('http://cdn.example/a.png', options),
    ).rejects.toMatchObject({ code: 'URL_INVALID' });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('does not send the second request of a redirect to a private address', async () => {
    jest
      .mocked(lookup)
      .mockResolvedValueOnce(PUBLIC as never)
      .mockResolvedValueOnce([
        { address: '169.254.169.254', family: 4 },
      ] as never);
    jest
      .mocked(https.request)
      .mockImplementationOnce(
        reply(302, 'https://metadata.example/x') as never,
      );
    await expect(
      fetchPublicMedia('https://cdn.example/a.png', options),
    ).rejects.toMatchObject({ code: 'HOST_BLOCKED' });
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  it('blocks a redirect straight to a literal loopback address', async () => {
    jest
      .mocked(https.request)
      .mockImplementationOnce(reply(301, 'https://127.0.0.1/admin') as never);
    await expect(
      fetchPublicMedia('https://cdn.example/a.png', options),
    ).rejects.toMatchObject({ code: 'HOST_BLOCKED' });
    expect(https.request).toHaveBeenCalledTimes(1);
  });

  it('blocks a redirect downgrade to HTTP when HTTP is not allowed', async () => {
    jest
      .mocked(https.request)
      .mockImplementationOnce(reply(302, 'http://cdn.example/a.png') as never);
    await expect(
      fetchPublicMedia('https://cdn.example/a.png', options),
    ).rejects.toMatchObject({ code: 'URL_INVALID' });
  });

  it('pins the socket to the checked address (DNS rebinding)', async () => {
    jest
      .mocked(lookup)
      .mockResolvedValueOnce(PUBLIC as never)
      .mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);
    jest.mocked(https.request).mockImplementationOnce(reply(200) as never);
    await fetchPublicMedia('https://rebind.example/a.png', options);
    const requestOptions = jest.mocked(https.request).mock
      .calls[0][0] as unknown as {
      lookup: (h: string, o: unknown, cb: (...a: unknown[]) => void) => void;
    };
    const callback = jest.fn();
    requestOptions.lookup('rebind.example', {}, callback);
    expect(callback).toHaveBeenCalledWith(null, '93.184.216.34', 4);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('times out a stuck DNS lookup instead of waiting for it', async () => {
    jest.mocked(lookup).mockReturnValue(new Promise(() => undefined) as never);
    await expect(
      fetchPublicMedia('https://slow-dns.example/a.png', {
        ...options,
        timeoutMs: 30,
      }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(https.request).not.toHaveBeenCalled();
  });

  it('downloads from a public CDN, also through a public redirect', async () => {
    jest
      .mocked(https.request)
      .mockImplementationOnce(reply(302, 'https://b2.example/photo') as never)
      .mockImplementationOnce(reply(200) as never);
    const result = await fetchPublicMedia('https://cdn.example/a.png', options);
    expect(result.status).toBe(200);
    expect(result.body).toHaveLength(300);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('uses plain HTTP only when allowed and still checks the address', async () => {
    jest.mocked(http.request).mockImplementationOnce(reply(200) as never);
    await expect(
      fetchPublicMedia('http://cdn.example/a.png', {
        ...options,
        allowHttp: true,
      }),
    ).resolves.toMatchObject({ status: 200 });
    jest
      .mocked(lookup)
      .mockResolvedValue([{ address: '192.168.0.9', family: 4 }] as never);
    await expect(
      fetchPublicMedia('http://lan.example/a.png', {
        ...options,
        allowHttp: true,
      }),
    ).rejects.toMatchObject({ code: 'HOST_BLOCKED' });
  });
});

describe('save-time media URL screening', () => {
  it('flags credentials, localhost and literal private IPs only', () => {
    for (const bad of [
      'https://u:p@cdn.example/a.png',
      'http://localhost/a.png',
      'http://127.0.0.1:3000/a.png',
      'http://[::1]/a.png',
      'https://10.0.0.1/a.png',
    ])
      expect(isUnsafeMediaUrl(new URL(bad))).toBe(true);
    expect(isUnsafeMediaUrl(new URL('https://cdn.example/a.png'))).toBe(false);
    expect(isUnsafeMediaUrl(new URL('https://93.184.216.34/a.png'))).toBe(
      false,
    );
    expect(isPublicAddress('2606:4700::1111')).toBe(true);
  });
});

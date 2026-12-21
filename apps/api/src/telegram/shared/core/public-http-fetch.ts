import { lookup } from 'node:dns/promises';
import * as http from 'node:http';
import * as https from 'node:https';
import { isIP } from 'node:net';

/**
 * Server-side download of a user-controlled URL (SSRF guard, security-02).
 * Every hop: no credentials in the URL, every DNS answer must be a public
 * address, the socket is pinned to the checked address (no second DNS lookup,
 * so no rebinding window) and redirects are re-validated before the next
 * request is sent. No queue, lock or extra wait is added.
 */
export type PublicFetchErrorCode =
  | 'URL_INVALID'
  | 'HOST_BLOCKED'
  | 'TIMEOUT'
  | 'TOO_LARGE';

export class PublicFetchError extends Error {
  constructor(readonly code: PublicFetchErrorCode) {
    super(`PUBLIC_FETCH_${code}`);
    this.name = 'PublicFetchError';
  }
}

export type PublicFetchOptions = {
  limitBytes: number;
  timeoutMs?: number;
  /** Redirects followed; each one is checked like the first request. */
  maxRedirects?: number;
  headers?: Record<string, string>;
  /** Plain HTTP is accepted only where legacy post media may still use it. */
  allowHttp?: boolean;
  deadline?: number;
};

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

const privateIpv4 = (ip: string) => {
  const p = ip.split('.').map(Number);
  return (
    p[0] === 0 ||
    p[0] === 10 ||
    p[0] === 127 ||
    p[0] >= 224 ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && (p[1] === 168 || (p[1] === 0 && p[2] === 0))) ||
    (p[0] === 198 && (p[1] === 18 || p[1] === 19))
  );
};

/** IPv4 outside private/reserved ranges, or IPv6 global unicast (2000::/3). */
export function isPublicAddress(ip: string) {
  const version = isIP(ip);
  if (version === 4) return !privateIpv4(ip);
  if (version === 6) {
    const first = ip.toLowerCase();
    return first.startsWith('2') || first.startsWith('3');
  }
  return false;
}

/**
 * Synchronous early check for save-time validation: credentials, localhost
 * names and literal non-public IPs. Hostnames still need the DNS check done
 * by fetchPublicMedia at download time.
 */
export function isUnsafeMediaUrl(url: URL) {
  if (url.username || url.password) return true;
  // The local AI-posting stack serves its own media from localhost (task 192).
  if (url.pathname.startsWith('/local-object-storage/')) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  return isIP(host) !== 0 && !isPublicAddress(host);
}

/** DNS counts against the same deadline as the request, so a stuck resolver cannot stall a publication. */
async function resolveBeforeDeadline(hostname: string, deadline: number) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new PublicFetchError('TIMEOUT')),
          Math.max(1, deadline - Date.now()),
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPublicMedia(
  value: string | URL,
  options: PublicFetchOptions,
  redirectsLeft = options.maxRedirects ?? 5,
): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const deadline = options.deadline ?? Date.now() + timeoutMs;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PublicFetchError('URL_INVALID');
  }
  const secure = url.protocol === 'https:';
  if (
    (!secure && !(options.allowHttp && url.protocol === 'http:')) ||
    url.username ||
    url.password
  )
    throw new PublicFetchError('URL_INVALID');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) }]
    : await resolveBeforeDeadline(hostname, deadline);
  if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address)))
    throw new PublicFetchError('HOST_BLOCKED');
  const pinned = addresses.find(({ family }) => family === 4) ?? addresses[0];
  if (Date.now() >= deadline) throw new PublicFetchError('TIMEOUT');
  const transport = secure ? https : http;
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const request = transport.request(
      {
        hostname,
        port: url.port ? Number(url.port) : secure ? 443 : 80,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
        servername: secure && !isIP(hostname) ? hostname : undefined,
        headers: options.headers,
        lookup: ((
          _hostname: string,
          lookupOptions: unknown,
          callback: (...args: any[]) => void,
        ) => {
          const record = { address: pinned.address, family: pinned.family };
          if ((lookupOptions as { all?: boolean })?.all)
            callback(null, [record]);
          else callback(null, record.address, record.family);
        }) as never,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (
          REDIRECT_STATUSES.includes(status) &&
          redirectsLeft > 0 &&
          location
        ) {
          response.destroy();
          try {
            resolve(
              fetchPublicMedia(
                new URL(location, url),
                { ...options, deadline },
                redirectsLeft - 1,
              ),
            );
          } catch {
            reject(new PublicFetchError('URL_INVALID'));
          }
          return;
        }
        if (
          Number(response.headers['content-length'] ?? 0) > options.limitBytes
        ) {
          response.destroy();
          reject(new PublicFetchError('TOO_LARGE'));
          return;
        }
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > options.limitBytes) {
            response.destroy(new PublicFetchError('TOO_LARGE'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () =>
          resolve({
            status,
            headers: response.headers,
            body: Buffer.concat(chunks),
          }),
        );
        response.on('error', reject);
      },
    );
    request.setTimeout(timeoutMs, () =>
      request.destroy(new PublicFetchError('TIMEOUT')),
    );
    request.on('error', reject);
    request.end();
  });
}

/** Same download as a fetch-style Response, for callers written against fetch. */
export async function fetchPublicMediaResponse(
  value: string | URL,
  options: PublicFetchOptions,
) {
  const { status, headers, body } = await fetchPublicMedia(value, options);
  const flat = new Headers();
  for (const [key, entry] of Object.entries(headers))
    if (entry !== undefined)
      flat.set(key, Array.isArray(entry) ? entry.join(', ') : entry);
  return new Response(
    [204, 205, 304].includes(status) ? null : new Uint8Array(body),
    {
      status,
      headers: flat,
    },
  );
}

import sharp from 'sharp';
import { TelegramInviteExpiredError } from './telegram-invite-preview.service';
import {
  parseTelegramInvitePage,
  readTelegramInviteState,
  TelegramInvitePageService,
} from './telegram-invite-page.service';

const hash = '+SyntheticHash1';
const photo = 'https://cdn4.telesco.pe/file/abc.jpg';
const html = (title: string, src = photo) =>
  `<meta property="og:title" content="x"><div class="tgme_page_photo">
<a href="tg://join?invite=x"><img class="tgme_page_photo_image" src="${src}"></a></div>
<div class="tgme_page_title" dir="auto">
<span dir="auto">${title}</span>
</div><div class="tgme_page_extra">5 subscribers</div>`;
const general =
  '<meta property="og:title" content="Join group chat on Telegram"><div class="tgme_page_icon"></div>';
const page = (body: string, init: ResponseInit = {}) =>
  new Response(body, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
    ...init,
  });

describe('the public page of an invite', () => {
  const request = jest.spyOn(globalThis, 'fetch');
  beforeEach(() => request.mockReset());
  afterAll(() => request.mockRestore());

  it('calls an invite dead only on the general page of Telegram', async () => {
    request.mockResolvedValueOnce(page(html('Books')));
    await expect(readTelegramInviteState('SyntheticHash1')).resolves.toBe(
      'ALIVE',
    );
    request.mockResolvedValueOnce(page(general));
    await expect(readTelegramInviteState('SyntheticHash1')).resolves.toBe(
      'DEAD',
    );
    request.mockResolvedValueOnce(page('<title>Captcha</title>'));
    await expect(readTelegramInviteState('SyntheticHash1')).resolves.toBe(
      'UNKNOWN',
    );
    request.mockResolvedValueOnce(page(general, { status: 429 }));
    await expect(readTelegramInviteState('SyntheticHash1')).resolves.toBe(
      'UNKNOWN',
    );
    request.mockRejectedValueOnce(new Error('offline'));
    await expect(readTelegramInviteState('SyntheticHash1')).resolves.toBe(
      'UNKNOWN',
    );
    expect(request).toHaveBeenCalledWith(
      'https://t.me/+SyntheticHash1',
      expect.anything(),
    );
  });

  it('uses the account preview for a private invite when the public page has no channel data', async () => {
    request.mockResolvedValueOnce(page(general));
    const preview = {
      read: jest.fn().mockResolvedValue({
        title: 'Books',
        photoUrl: 'data:image/webp;base64,abc',
        subscribers: 42,
      }),
    };
    const Service = TelegramInvitePageService as unknown as new (
      adapter: typeof preview,
    ) => TelegramInvitePageService;
    await expect(new Service(preview).read(hash)).resolves.toEqual({
      title: 'Books',
      photoUrl: 'data:image/webp;base64,abc',
      subscribers: 42,
    });
  });

  it('passes an expired invite reason to a creating caller without caching it', async () => {
    request.mockResolvedValue(page(general));
    const preview = { read: jest.fn().mockRejectedValueOnce(new TelegramInviteExpiredError()).mockResolvedValueOnce({ title: 'Books', photoUrl: null, subscribers: 42 }) };
    const service = new TelegramInvitePageService(preview as never);
    await expect(service.read(hash, 'allowed', true)).rejects.toBeInstanceOf(TelegramInviteExpiredError);
    await expect(service.read(hash, 'allowed', true)).resolves.toMatchObject({ title: 'Books' });
  });

  it('fills missing private invite details from the account preview', async () => {
    request.mockResolvedValueOnce(
      page(html('Books', '').replace('5 subscribers', '')),
    );
    const preview = {
      read: jest.fn().mockResolvedValue({
        title: 'Books',
        photoUrl: 'data:image/webp;base64,abc',
        subscribers: 42,
      }),
    };
    const Service = TelegramInvitePageService as unknown as new (
      adapter: typeof preview,
    ) => TelegramInvitePageService;
    await expect(new Service(preview).read(hash)).resolves.toEqual({
      title: 'Books',
      photoUrl: 'data:image/webp;base64,abc',
      subscribers: 42,
    });
  });

  it('keeps public details if an account preview fails', async () => {
    request.mockResolvedValueOnce(page(html('Books', '')));
    const preview = { read: jest.fn().mockRejectedValue(new Error('offline')) };
    const Service = TelegramInvitePageService as unknown as new (
      adapter: typeof preview,
    ) => TelegramInvitePageService;
    await expect(new Service(preview).read(hash)).resolves.toEqual({
      title: 'Books',
      photoUrl: null,
      subscribers: 5,
    });
  });

  it('still tries the account preview when the public page is unavailable', async () => {
    request.mockRejectedValueOnce(new Error('offline'));
    const preview = {
      read: jest
        .fn()
        .mockResolvedValue({ title: 'Books', photoUrl: null, subscribers: 42 }),
    };
    const Service = TelegramInvitePageService as unknown as new (
      adapter: typeof preview,
    ) => TelegramInvitePageService;
    await expect(new Service(preview).read(hash)).resolves.toMatchObject({
      title: 'Books',
      subscribers: 42,
    });
  });

  it('does not share a private invite preview between workspaces', async () => {
    request.mockResolvedValue(page(general));
    const preview = {
      read: jest
        .fn()
        .mockImplementation((_lead: string, workspace: string) =>
          Promise.resolve(
            workspace === 'allowed'
              ? { title: 'Books', photoUrl: null, subscribers: 42 }
              : null,
          ),
        ),
    };
    const Service = TelegramInvitePageService as unknown as new (
      adapter: typeof preview,
    ) => { read(lead: string, workspace: string): Promise<unknown> };
    const service = new Service(preview);
    await expect(service.read(hash, 'allowed')).resolves.toMatchObject({
      title: 'Books',
    });
    await expect(service.read(hash, 'other')).resolves.toBeNull();
  });

  it('tries again after a temporary failure', async () => {
    request.mockRejectedValueOnce(new Error('temporary failure'));
    request.mockResolvedValueOnce(page(html('Books', '')));
    const service = new TelegramInvitePageService();
    await expect(service.read(hash)).resolves.toBeNull();
    await expect(service.read(hash)).resolves.toMatchObject({ title: 'Books' });
  });

  it.each([
    ['Test 2', 'Test 2'],
    ['Tom &amp; &#39;Jerry&#39; &lt;b&gt; &#x1F373;', "Tom & 'Jerry' <b> 🍳"],
    ['  a <i class="emoji"><b>🍳</b></i>\n b ', 'a 🍳 b'],
    ['&#0;&#99999999;x', '&#99999999;x'],
  ])('reads the name as plain text: %s', (source, title) => {
    expect(parseTelegramInvitePage(html(source))).toEqual({
      title,
      photo,
      subscribers: 5,
    });
  });

  it.each([
    ['23 107 subscribers', 23107],
    ['1 subscriber', 1],
    ['9&nbsp;617&nbsp;343 subscribers', 9617343],
    ['1 204 members, 31 online', 1204],
    ['7 826 750 monthly users', null],
    ['@somebody', null],
    ['', null],
  ])('reads how many people are there: %s', (extra, subscribers) => {
    const body = html('Books').replace('5 subscribers', extra);
    expect(parseTelegramInvitePage(body)).toMatchObject({ subscribers });
  });

  it('leaves the mark of a verified channel out of its name', () => {
    expect(
      parseTelegramInvitePage(
        html('Books</span><i class="verified-icon"> ✔</i><span>'),
      ),
    ).toMatchObject({ title: 'Books' });
  });

  it('knows a public channel by its name, and a person or a bot is not one', async () => {
    const service = new TelegramInvitePageService();
    request.mockImplementation((address) =>
      Promise.resolve(
        page(
          html('Books', '').replace(
            '5 subscribers',
            address === 'https://t.me/books' ? '5 subscribers' : '@somebody',
          ),
        ),
      ),
    );
    await expect(service.read('books')).resolves.toMatchObject({
      title: 'Books',
      subscribers: 5,
    });
    await expect(service.read('somebody')).resolves.toBeNull();
  });

  it.each([general, '', html('  '), '<html>'])(
    'finds no name on a page without a channel: %#',
    (body) => expect(parseTelegramInvitePage(body)).toBeNull(),
  );

  it('asks t.me once, without following a redirect, and keeps a small picture', async () => {
    const picture = await sharp({
      create: { width: 8, height: 8, channels: 3, background: 'red' },
    })
      .jpeg()
      .toBuffer();
    request.mockResolvedValueOnce(page(html('Books'))).mockResolvedValueOnce(
      new Response(new Uint8Array(picture), {
        headers: { 'content-type': 'image/jpeg' },
      }),
    );
    const service = new TelegramInvitePageService();
    const [found, again] = await Promise.all([
      service.read(hash),
      service.read(hash),
    ]);
    expect(found).toEqual(again);
    expect(found?.title).toBe('Books');
    expect(found?.photoUrl).toMatch(/^data:image\/webp;base64,/);
    expect(
      request.mock.calls.map(([address]) =>
        address instanceof URL ? address.href : address,
      ),
    ).toEqual([`https://t.me/${hash}`, photo]);
    for (const [, init] of request.mock.calls)
      expect(init).toMatchObject({ redirect: 'error' });
  });

  it.each([
    'data:image/svg+xml;base64,PHN2Zz4=',
    'http://cdn4.telesco.pe/file/abc.jpg',
    'https://telesco.pe.example.com/a.jpg',
    'https://example.com/cdn4.telesco.pe/a.jpg',
    'https://cdn4.telesco.pe:8443/a.jpg',
    'https://127.0.0.1/a.jpg',
    'not an address',
  ])('takes no picture from %s', async (src) => {
    request.mockResolvedValueOnce(page(html('Books', src)));
    await expect(new TelegramInvitePageService().read(hash)).resolves.toEqual({
      title: 'Books',
      photoUrl: null,
      subscribers: 5,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('keeps the name when the picture fails', async () => {
    request
      .mockResolvedValueOnce(page(html('Books')))
      .mockRejectedValueOnce(new Error('timeout'));
    await expect(new TelegramInvitePageService().read(hash)).resolves.toEqual({
      title: 'Books',
      photoUrl: null,
      subscribers: 5,
    });
  });

  it.each<[string, () => Promise<Response>]>([
    [
      'a timeout',
      () => Promise.reject(new DOMException('late', 'TimeoutError')),
    ],
    ['a redirect', () => Promise.reject(new TypeError('unexpected redirect'))],
    ['an empty answer', () => Promise.resolve(page(''))],
    ['no body', () => Promise.resolve(new Response(null, { status: 200 }))],
    ['a refusal', () => Promise.resolve(page(html('x'), { status: 429 }))],
    [
      'another type',
      () =>
        Promise.resolve(
          page(html('x'), { headers: { 'content-type': 'image/png' } }),
        ),
    ],
    [
      'an endless page',
      () => Promise.resolve(page(html('x') + ' '.repeat(300 * 1024))),
    ],
  ])('allows another attempt after %s', async (_name, answer) => {
    request.mockImplementation(answer);
    const service = new TelegramInvitePageService();
    await expect(service.read(hash)).resolves.toBeNull();
    await expect(service.read(hash)).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('sends nothing for a strange invite and at most twenty requests a minute', async () => {
    const service = new TelegramInvitePageService();
    await service.read('../../evil?x=1');
    expect(request).not.toHaveBeenCalled();
    request.mockImplementation(() => Promise.resolve(page(general)));
    for (let index = 0; index < 25; index += 1)
      await service.read(`+SyntheticHash${index}`);
    expect(request).toHaveBeenCalledTimes(20);
  });
});

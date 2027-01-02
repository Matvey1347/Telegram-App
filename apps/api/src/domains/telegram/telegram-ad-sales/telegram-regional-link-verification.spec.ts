import {
  inspectRegionalChannel,
  verifyRegionalLink,
} from './telegram-regional-link-verification';

describe('regional channel inspection', () => {
  describe('while Telegram holds the account after many invites', () => {
    const flood = { state: 'flood', retryAfterSeconds: 300 };
    const held = (lead: string, name: string) =>
      inspectRegionalChannel(
        { inspect: jest.fn().mockResolvedValue(flood) } as never,
        name,
        `https://t.me/${lead}`,
        'workspace',
      );
    const page = (html: string) =>
      jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(
          new Response(html, { headers: { 'content-type': 'text/html' } }),
        );
    const named =
      '<div class="tgme_page_title" dir="auto"><span>Полтава | Репортер</span></div>';
    afterEach(() => jest.restoreAllMocks());

    it('takes the name of the channel from the public page of the invite', async () => {
      const fetched = page(named);
      await expect(held('+SyntheticHash1', 'Полтава')).resolves.toEqual({
        state: 'unknown',
        title: 'Полтава | Репортер',
      });
      expect(fetched.mock.calls.map(([address]) => address)).toEqual([
        'https://t.me/+SyntheticHash1',
      ]);
    });

    it('still refuses an invite of another channel', async () => {
      page(named);
      await expect(held('+SyntheticHash1', 'Суми')).resolves.toEqual({
        state: 'mismatch',
        title: 'Полтава | Репортер',
      });
    });

    it('asks to wait when the public page names no channel', async () => {
      page('<html></html>');
      await expect(held('+SyntheticHash1', 'Полтава')).resolves.toEqual(flood);
    });

    it('asks to wait for a public name, which may belong to a person', async () => {
      const fetched = page(named);
      await expect(held('some_channel', 'Полтава')).resolves.toEqual(flood);
      expect(fetched).not.toHaveBeenCalled();
    });
  });

  it('rejects a resolved title that differs from the supplied channel name', async () => {
    const preview = {
      inspect: jest.fn().mockResolvedValue({
        state: 'known',
        channelId: '44',
        title: 'Репортёр Суми',
      }),
    };
    await expect(
      inspectRegionalChannel(
        preview as never,
        'Репортёр Київ',
        't.me/some_channel',
        'workspace',
      ),
    ).resolves.toEqual({ state: 'mismatch', title: 'Репортёр Суми' });
  });

  it.each([
    ['Полтава', 'Полтава | Репортер'],
    ['Івано-Франківськ', 'Івано - Франківськ | Репортер'],
    ['кривий ріг', 'Репортер: Кривий Ріг'],
  ])(
    'accepts the city %s as a name for the channel "%s"',
    async (name, title) => {
      const preview = {
        inspect: jest.fn().mockResolvedValue({ state: 'unknown', title }),
      };
      await expect(
        inspectRegionalChannel(
          preview as never,
          name,
          't.me/+SyntheticHash1',
          'workspace',
        ),
      ).resolves.toEqual({ state: 'unknown', title });
    },
  );

  it.each([
    ['Полтава', 'Суми | Репортер'],
    ['Львів', 'Львівщина | Репортер'],
    ['Кривий Ріг', 'Кривий | Репортер Ріг'],
    ['🔗', 'Суми | Репортер'],
  ])('still refuses %s for the channel "%s"', async (name, title) => {
    const preview = {
      inspect: jest.fn().mockResolvedValue({ state: 'unknown', title }),
    };
    await expect(
      inspectRegionalChannel(
        preview as never,
        name,
        't.me/+SyntheticHash1',
        'workspace',
      ),
    ).resolves.toEqual({ state: 'mismatch', title });
  });

  it('offers the Telegram title without claiming an unknown identity was verified', async () => {
    const preview = {
      inspect: jest
        .fn()
        .mockResolvedValue({ state: 'unknown', title: 'Репортёр Київ' }),
    };
    await expect(
      inspectRegionalChannel(
        preview as never,
        '',
        't.me/+SyntheticHash1',
        'workspace',
      ),
    ).resolves.toEqual({ state: 'unknown', title: 'Репортёр Київ' });
  });
});

describe('regional link verification', () => {
  it('rejects a known link to another channel', async () => {
    const preview = {
      identify: jest
        .fn()
        .mockResolvedValue({ state: 'known', channelId: '44' }),
    };
    await expect(
      verifyRegionalLink(
        preview as never,
        '45',
        't.me/+SyntheticHash1',
        'workspace',
      ),
    ).resolves.toEqual({ state: 'mismatch' });
  });

  it('retains the unknown and rate-limited states', async () => {
    const preview = {
      identify: jest
        .fn()
        .mockResolvedValue({ state: 'flood', retryAfterSeconds: 30 }),
    };
    await expect(
      verifyRegionalLink(
        preview as never,
        '45',
        't.me/+SyntheticHash1',
        'workspace',
      ),
    ).resolves.toEqual({ state: 'flood', retryAfterSeconds: 30 });
    await expect(
      verifyRegionalLink(
        preview as never,
        null,
        't.me/+SyntheticHash1',
        'workspace',
      ),
    ).resolves.toEqual({ state: 'flood', retryAfterSeconds: 30 });
  });

  it('rejects invalid links even when the channel identity is unknown', async () => {
    const preview = {
      identify: jest
        .fn()
        .mockResolvedValueOnce({ state: 'invalid' })
        .mockResolvedValueOnce({ state: 'known', channelId: '44' }),
    };
    await expect(
      verifyRegionalLink(
        preview as never,
        null,
        't.me/+SyntheticHash1',
        'workspace',
      ),
    ).resolves.toEqual({ state: 'invalid' });
    await expect(
      verifyRegionalLink(
        preview as never,
        null,
        't.me/+SyntheticHash2',
        'workspace',
      ),
    ).resolves.toEqual({ state: 'unknown' });
  });
});

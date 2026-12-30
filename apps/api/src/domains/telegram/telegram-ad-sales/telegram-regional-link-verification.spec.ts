import { verifyRegionalLink } from './telegram-regional-link-verification';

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

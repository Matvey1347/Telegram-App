import { recoveryPublisherIds } from './channel-recovery-publishers';

const source = (sourceId: string, over: Record<string, unknown> = {}) => ({
  sourceId,
  sourceType: 'MTPROTO',
  permissions: { canPostMessages: true, canDeleteMessages: true },
  ...over,
});

describe('recovery publishers', () => {
  it('reads only the requested workspace channel and ranks publishable MTProto sources', async () => {
    const sourcesForChannel = jest.fn().mockResolvedValue([
      source('older', { accountLastCheckedAt: '2026-01-01T00:00:00Z' }),
      source('bot', { sourceType: 'BOT' }),
      source('disabled', { mtprotoPublishingEnabled: false }),
      source('no-post', {
        permissions: { canPostMessages: false, canDeleteMessages: true },
      }),
      source('no-delete', {
        permissions: { canPostMessages: true, canDeleteMessages: false },
      }),
      source('newer', { accountLastCheckedAt: '2026-02-01T00:00:00Z' }),
    ]);

    await expect(
      recoveryPublisherIds({ sourcesForChannel }, 'workspace', 'channel'),
    ).resolves.toEqual(['newer', 'older']);
    expect(sourcesForChannel.mock.calls).toEqual([['workspace', 'channel']]);
  });

  it('propagates a source lookup failure instead of reporting no publishers', async () => {
    const sourcesForChannel = jest.fn().mockRejectedValue(new Error('db'));

    await expect(
      recoveryPublisherIds({ sourcesForChannel }, 'workspace', 'channel'),
    ).rejects.toThrow('db');
  });
});

import { rotationClients } from './telegram-lead-rotation';

const now = new Date('2026-12-30T12:00:00Z');
const placement = (status: string, scheduledAt: string, publishedAt: string | null = null, saleStatus = 'CONFIRMED') => ({
  status, scheduledAt: new Date(scheduledAt), publishedAt: publishedAt ? new Date(publishedAt) : null, sale: { status: saleStatus },
});
const channel = (id: string, placements: ReturnType<typeof placement>[] = []) => ({
  id, title: id, photoUrl: null, leadUnitPrice: null, links: [{ id: `${id}-link`, url: `https://t.me/${id}`, archivedAt: null, placements }],
});
const client = (id: string, channels: ReturnType<typeof channel>[]) => ({
  id, displayName: id, telegramUsername: null, telegramPhotoUrl: null, totalSalesCount: 0, leadUnitPrice: null, channels,
});

describe('lead rotation', () => {
  it('orders never used and oldest channels before planned ones and ignores cancelled placements', () => {
    const result = rotationClients([
      client('scheduled', [channel('scheduled', [placement('SCHEDULED', '2027-01-03T00:00:00Z')])]),
      client('used', [channel('used', [placement('PUBLISHED', '2026-10-01T00:00:00Z', '2026-10-01T01:00:00Z')])]),
      client('never', [channel('never', [placement('CANCELLED', '2027-01-01T00:00:00Z'), placement('SCHEDULED', '2027-01-02T00:00:00Z', null, 'CANCELLED')])]),
    ], now);
    expect(result.map(item => item.id)).toEqual(['never', 'used', 'scheduled']);
    expect(result[0].channels[0]).toMatchObject({ lastUsedAt: null, plannedAt: null });
    expect(result[1].channels[0].lastUsedAt).toBe('2026-10-01T01:00:00.000Z');
    expect(result[2].channels[0].plannedAt).toBe('2027-01-03T00:00:00.000Z');
  });
});

it('keeps clients without a channel or price and uses the client-wide price', () => {
  const noSetup = client('without', []);
  const priced = { ...client('priced', [channel('city')]), leadUnitPrice: '12.50' };
  const result = rotationClients([noSetup, priced], now);
  expect(result.find(item => item.id === 'without')?.leadConfiguration).toEqual({ hasChannel: false, hasPrice: false });
  expect(result.find(item => item.id === 'priced')?.leadConfiguration).toEqual({ hasChannel: true, hasPrice: true });
});

it('keeps an overdue scheduled placement out of the never-used recommendations', () => {
  const result = rotationClients([client('late', [channel('city', [placement('SCHEDULED', '2026-12-29T00:00:00Z')])])], now);
  expect(result[0].channels[0].plannedAt).toBe('2026-12-29T00:00:00.000Z');
});

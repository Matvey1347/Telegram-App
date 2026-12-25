import {
  linkAdvertiserToMatchingCrmPeer,
  mapAdvertiser,
} from './telegram-ad-sales-advertiser-identity';

describe('advertiser Telegram identity (task 9889)', () => {
  it('finds the unlinked CRM peer by username without regard to case', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    await linkAdvertiserToMatchingCrmPeer(
      { prisma: { telegramCrmPeer: { findFirst } } } as never,
      'workspace-1',
      'client-1',
      'dima',
    );
    expect(findFirst.mock.calls[0][0].where).toEqual({
      workspaceId: 'workspace-1',
      username: { equals: 'dima', mode: 'insensitive' },
      contactId: null,
    });
  });

  it('shows the linked peer photo, then the stored one, and keeps storage fields private', () => {
    const operations = {} as never;
    const base = {
      stage: 'NEW',
      _count: { sales: 0 },
      totalRevenueInPrimaryCurrency: 0,
      averageOrderValueInPrimaryCurrency: 0,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      telegramPhotoUrl: 'own',
      telegramPhotoCheckedAt: new Date(0),
    };
    const stored = mapAdvertiser(operations, { ...base, crmPeers: [{ telegramUserId: '7', photoUrl: null }] });
    expect(stored).toMatchObject({ photoUrl: 'own', telegramUserId: '7' });
    expect(stored).not.toHaveProperty('telegramPhotoUrl');
    expect(stored).not.toHaveProperty('telegramPhotoCheckedAt');
    expect(mapAdvertiser(operations, { ...base, crmPeers: [{ telegramUserId: '7', photoUrl: 'peer' }] }).photoUrl).toBe('peer');
  });
});

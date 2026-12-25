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
    const [[query]] = findFirst.mock.calls as Array<Array<{ where: unknown }>>;
    expect(query.where).toEqual({
      workspaceId: 'workspace-1',
      username: { equals: 'dima', mode: 'insensitive' },
      contactId: null,
    });
  });

  it('shows the linked peer photo, then the stored one, and keeps storage fields private', () => {
    const operations = {} as Parameters<typeof mapAdvertiser>[0];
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
    const map = (settings: object) =>
      (mapAdvertiser as (...args: unknown[]) => Record<string, unknown>)(
        operations,
        settings,
      );
    const stored = map({
      ...base,
      crmPeers: [{ telegramUserId: '7', photoUrl: null }],
    });
    expect(stored).toMatchObject({ photoUrl: 'own', telegramUserId: '7' });
    expect(stored).not.toHaveProperty('telegramPhotoUrl');
    expect(stored).not.toHaveProperty('telegramPhotoCheckedAt');
    const linked = map({
      ...base,
      crmPeers: [
        { telegramUserId: '7', photoUrl: 'data:image/webp;base64,peer' },
      ],
    });
    expect(linked.photoUrl).toBe('data:image/webp;base64,peer');
    expect(linked.avatarPresentation).toBeNull();
    const manual = map({
      ...base,
      avatarIcon: { id: 'i', type: 'image', name: 'Logo', imageUrl: '/logo.png' },
    });
    expect(manual.avatarPresentation).toMatchObject({ type: 'image', id: 'i' });
    expect(manual).not.toHaveProperty('avatarIcon');
  });
});

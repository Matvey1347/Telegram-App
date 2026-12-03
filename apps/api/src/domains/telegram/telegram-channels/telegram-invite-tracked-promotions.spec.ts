import { loadTrackedPromotionLinks } from './telegram-invite-tracked-promotions';

describe('loadTrackedPromotionLinks', () => {
  it('deduplicates current and completed plans and filters the destination channel', async () => {
    const target = { telegramChannelId: 'destination', inviteLinkId: 'link' };
    const findMany = jest.fn().mockResolvedValue([
      { targets: [target, { telegramChannelId: 'other', inviteLinkId: 'other-link' }, null] },
      { targets: [target, { telegramChannelId: 'destination', inviteLinkId: 'next' }] },
      { targets: {} },
    ]);
    const result = await loadTrackedPromotionLinks({ crossPromotionPlan: { findMany } } as never, 'workspace', 'destination');
    expect(result.size).toBe(1);
    expect([...result.get('destination')!]).toEqual(['link', 'next']);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        workspaceId: 'workspace', targets: { array_contains: [{ telegramChannelId: 'destination' }] },
        OR: expect.arrayContaining([{ status: { in: expect.arrayContaining(['COMPLETED']) } }]),
      }),
      select: { targets: true },
    }));
  });

  it('returns an empty map without inventing a link for malformed JSON', async () => {
    const findMany = jest.fn().mockResolvedValue([{ targets: [null, { inviteLinkId: 10, telegramChannelId: 'destination' }] }]);
    expect(await loadTrackedPromotionLinks({ crossPromotionPlan: { findMany } } as never, 'workspace')).toEqual(new Map());
  });
});

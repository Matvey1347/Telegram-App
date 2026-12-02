import { loadPromotionInviteLinkPeaks, observedRequestPeak } from './promotion-invite-link-peaks';

describe('promotion invite request peaks', () => {
  it('keeps a historical pending peak after all requests were accepted', () => {
    expect(observedRequestPeak(20, 0)).toBe(20);
    expect(observedRequestPeak(null, 0)).toBe(0);
    expect(observedRequestPeak(null, null)).toBeNull();
    expect(observedRequestPeak(18, 25)).toBe(25);
  });

  it('loads one scoped aggregation for the displayed unique links', async () => {
    const groupBy = jest.fn().mockResolvedValue([{ inviteLinkId: 'link', _max: { requestedCount: 17 } }]);
    const prisma = { telegramInviteLinkSnapshot: { groupBy } } as never;
    expect(await loadPromotionInviteLinkPeaks(prisma, 'workspace', [])).toEqual(new Map());
    expect(groupBy).not.toHaveBeenCalled();
    expect(await loadPromotionInviteLinkPeaks(prisma, 'workspace', ['link', 'link'])).toEqual(new Map([['link', 17]]));
    expect(groupBy).toHaveBeenCalledWith({
      by: ['inviteLinkId'], where: { workspaceId: 'workspace', inviteLinkId: { in: ['link'] } }, _max: { requestedCount: true },
    });
  });
});

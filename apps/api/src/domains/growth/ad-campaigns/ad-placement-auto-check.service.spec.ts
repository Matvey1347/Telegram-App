import { BadRequestException } from '@nestjs/common';
import { AdPlacementAutoCheckService } from './ad-placement-auto-check.service';

const now = new Date('2026-12-24T04:00:00.000Z');
const recent = { gte: new Date('2026-12-21T04:00:00.000Z'), lte: now };

function setup(campaigns: string[], plans: string[]) {
  const rows = (ids: string[]) =>
    jest.fn().mockResolvedValue(ids.map((id) => ({ id })));
  const prisma = {
    adCampaign: { findMany: rows(campaigns) },
    crossPromotionPlan: { findMany: rows(plans) },
  };
  const collection = {
    check: jest.fn<Promise<unknown>, unknown[]>().mockResolvedValue({}),
    checkPlan: jest.fn<Promise<unknown>, unknown[]>().mockResolvedValue({}),
  };
  const service = new AdPlacementAutoCheckService(
    prisma as never,
    collection as never,
  );
  return { service, prisma, collection };
}

const automatic = expect.objectContaining({
  nonPublishingOnly: true,
}) as unknown;

describe('AdPlacementAutoCheckService', () => {
  it('checks the campaigns and mutual promotions placed in the last three days', async () => {
    const { service, prisma, collection } = setup(['c'], ['p']);
    await expect(service.checkRecent('w', now)).resolves.toBe(2);
    expect(prisma.adCampaign.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'w',
          excludeFromAnalytics: false,
          placementDate: recent,
        },
        take: 10,
      }),
    );
    expect(prisma.crossPromotionPlan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'w',
          kind: 'DIRECT_MUTUAL',
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          scheduledAt: recent,
        },
        take: 9,
      }),
    );
    expect(collection.check).toHaveBeenCalledWith('w', 'c', [], automatic);
    expect(collection.checkPlan).toHaveBeenCalledWith('w', 'p', [], automatic);
  });

  it('goes on past a placement that has nothing to search for', async () => {
    const { service, collection } = setup(['a', 'b'], []);
    collection.check.mockRejectedValueOnce(
      new BadRequestException('AD_PLACEMENT_LINK_MISSING'),
    );
    await expect(service.checkRecent('w', now)).resolves.toBe(1);
    expect(collection.check).toHaveBeenCalledTimes(2);
  });

  it('stops after Telegram asks to wait', async () => {
    const { service, collection } = setup(['a', 'b'], ['p']);
    collection.check.mockImplementationOnce((...args: unknown[]) => {
      (args[3] as { onFlood: () => void }).onFlood();
      return Promise.resolve({});
    });
    await service.checkRecent('w', now);
    expect(collection.check).toHaveBeenCalledTimes(1);
    expect(collection.checkPlan).not.toHaveBeenCalled();
  });
});

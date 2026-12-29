import { BadRequestException } from '@nestjs/common';
import { AdPlacementAutoCheckService } from './ad-placement-auto-check.service';

const now = new Date('2026-12-24T04:00:00.000Z');
const recent = { gte: new Date('2026-12-21T04:00:00.000Z'), lte: now };

function setup(campaigns: string[], plans: string[], planDate = now) {
  const prisma = {
    adCampaign: {
      findMany: jest
        .fn()
        .mockResolvedValue(campaigns.map((id) => ({ id, placementDate: now }))),
    },
    crossPromotionPlan: {
      findMany: jest
        .fn()
        .mockResolvedValue(plans.map((id) => ({ id, scheduledAt: planDate }))),
    },
    telegramManagedPost: { findFirst: jest.fn().mockResolvedValue(null) },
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
  preferNonPublishing: true,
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
        take: 10,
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

  it('searches the ten newest placements of both kinds', async () => {
    const ids = (kind: string) =>
      Array.from({ length: 10 }, (_, index) => `${kind}${index}`);
    const newer = new Date(now.getTime() + 1);
    const { service, collection } = setup(ids('c'), ids('p'), newer);
    await expect(service.checkRecent('w', now)).resolves.toBe(10);
    expect(collection.checkPlan).toHaveBeenCalledTimes(10);
    expect(collection.check).not.toHaveBeenCalled();
  });

  it('yields to a publication of the workspace that is about to go out', async () => {
    const { service, prisma, collection } = setup(['a', 'b'], []);
    prisma.telegramManagedPost.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'post' });
    await expect(service.checkRecent('w', now)).resolves.toBe(1);
    expect(collection.check).toHaveBeenCalledTimes(1);
    expect(prisma.telegramManagedPost.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'w',
          sourceType: 'MTPROTO',
        }) as unknown,
      }),
    );
  });

  it('asks nothing when nothing was placed lately', async () => {
    const { service, prisma } = setup([], []);
    await expect(service.checkRecent('w', now)).resolves.toBe(0);
    expect(prisma.telegramManagedPost.findFirst).not.toHaveBeenCalled();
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

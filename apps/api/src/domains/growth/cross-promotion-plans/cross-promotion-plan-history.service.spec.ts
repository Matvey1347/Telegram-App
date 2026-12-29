import { NotFoundException } from '@nestjs/common';
import { CrossPromotionPlanHistoryService } from './cross-promotion-plan-history.service';

const planRow = (id: string) => ({
  id,
  workspaceId: 'workspace-1',
  kind: 'DIRECT_MUTUAL',
  status: 'COMPLETED',
  advertiserId: 'partner-1',
  scheduledAt: new Date('2020-01-01T08:00:00Z'),
  trackingEndsAt: new Date('2020-01-03T08:00:00Z'),
  publisherChannelIds: ['ch-a'],
  partnerChannelIds: ['p-1'],
  targets: [],
  baselineTargetCounters: [],
  baselinePublisherSubscribers: [],
  publicationPost: { publisherPlacements: [] },
  placementPostIds: [],
});

function setup() {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'plan' }]),
    crossPromotionPlan: {
      findFirst: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(planRow(where.id)),
      ),
      update: jest.fn().mockResolvedValue({ id: 'plan-1' }),
      delete: jest.fn().mockResolvedValue(undefined),
    },
  };
  const prisma = {
    crossPromotionPlan: tx.crossPromotionPlan,
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
  };
  const shape = jest.fn().mockResolvedValue({ id: 'shaped' });
  const service = new CrossPromotionPlanHistoryService(
    prisma as never,
    { shape } as never,
  );
  return { service, prisma, tx, shape };
}

describe('CrossPromotionPlanHistoryService', () => {
  it('reads both plans in the given workspace and merges them in one transaction', async () => {
    const { service, prisma, tx, shape } = setup();

    await expect(
      service.mergeHistorical('workspace-1', 'plan-1', 'plan-2'),
    ).resolves.toEqual({ id: 'shaped' });

    expect(prisma.crossPromotionPlan.findFirst.mock.calls).toEqual([
      [{ where: { id: 'plan-1', workspaceId: 'workspace-1' } }],
      [{ where: { id: 'plan-2', workspaceId: 'workspace-1' } }],
    ]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      'plan-1',
      'workspace-1',
    );
    expect(tx.$queryRaw).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      'plan-2',
      'workspace-1',
    );
    expect(tx.crossPromotionPlan.delete).toHaveBeenCalledWith({
      where: { id: 'plan-2' },
    });
    expect(shape).toHaveBeenCalledWith('workspace-1', { id: 'plan-1' });
  });

  it('writes nothing when a plan is missing from the workspace', async () => {
    const { service, prisma } = setup();
    prisma.crossPromotionPlan.findFirst.mockResolvedValue(null as never);

    await expect(
      service.mergeHistorical('workspace-2', 'plan-1', 'plan-2'),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

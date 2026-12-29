import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';

/** Characterization of mergeHistorical: same behaviour before and after the pure-transform extraction. */
const past = (day: number) => new Date(Date.UTC(2020, 0, day, 8));
const planRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  workspaceId: 'workspace-1',
  kind: 'DIRECT_MUTUAL',
  status: 'COMPLETED',
  advertiserId: 'partner-1',
  scheduledAt: past(id === 'plan-1' ? 2 : 1),
  trackingEndsAt: id === 'plan-1' ? past(3) : past(5),
  publisherChannelIds: [id === 'plan-1' ? 'ch-b' : 'ch-a'],
  partnerChannelIds: ['p-1'],
  targets: [{ telegramChannelId: 't-1', inviteLinkId: 'l-1' }],
  baselineTargetCounters: [
    { inviteLinkId: 'l-1', joinedCount: 1, requestedCount: 0 },
  ],
  baselinePublisherSubscribers: [
    { telegramChannelId: 'ch-a', subscribersCount: 10 },
  ],
  publicationPost: {
    title: id,
    text: id,
    publisherPlacements: [
      { telegramChannelId: 'ch-a', scheduledAt: past(1).toISOString() },
    ],
  },
  placementPostIds: [
    { telegramChannelId: 'ch-a', managedPostId: `post-${id}` },
  ],
  ...over,
});

function setup(rows: Record<string, unknown>) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    crossPromotionPlan: {
      update: jest.fn((args: { where: { id: string }; data: object }) =>
        Promise.resolve({ id: 'plan-1', ...args.data }),
      ),
      delete: jest.fn((args: { where: { id: string } }) =>
        Promise.resolve(args.where.id).then(() => undefined),
      ),
    },
  };
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn(
        ({ where }: { where: { id: string; workspaceId: string } }) =>
          Promise.resolve(
            where.workspaceId === 'workspace-1'
              ? (rows[where.id] ?? null)
              : null,
          ),
      ),
    },
    // Writes are staged and committed only when the callback resolves.
    committed: [] as string[],
    $transaction: jest.fn(async (run: (client: typeof tx) => unknown) => {
      const staged: string[] = [];
      const stagedTx = {
        $executeRaw: tx.$executeRaw,
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'plan' }]),
        crossPromotionPlan: {
          findFirst: prisma.crossPromotionPlan.findFirst,
          update: (args: { where: { id: string }; data: object }) =>
            Promise.resolve(tx.crossPromotionPlan.update(args)).then((row) => {
              staged.push(`update:${args.where.id}`);
              return row;
            }),
          delete: (args: { where: { id: string } }) =>
            Promise.resolve(tx.crossPromotionPlan.delete(args)).then(() => {
              staged.push(`delete:${args.where.id}`);
            }),
        },
      };
      const result = await run(stagedTx as never);
      prisma.committed.push(...staged);
      return result;
    }),
  };
  const shape = jest.fn((_: string, row: unknown) => Promise.resolve(row));
  const service = new CrossPromotionPlansService(
    prisma as never,
    {
      resolveWorkspaceIdForUser: () => Promise.resolve('workspace-1'),
    } as never,
    { shape } as never,
    {} as never,
    {} as never,
  );
  return { service, prisma, tx, shape };
}

describe('mergeHistorical', () => {
  const both = () => ({
    'plan-1': planRow('plan-1'),
    'plan-2': planRow('plan-2'),
  });

  it('keeps distinct promo rows even when channel, promo and link match', async () => {
    const first = {
      clientId: 'first',
      telegramChannelId: 't-1',
      promoId: 'p-1',
      inviteLinkId: 'l-1',
    };
    const second = { ...first, clientId: 'second' };
    const { service, tx } = setup({
      'plan-1': planRow('plan-1', { targets: [first, second] }),
      'plan-2': planRow('plan-2', { targets: [] }),
    });
    await service.mergeHistorical('user-1', 'plan-1', 'plan-2');
    expect(tx.crossPromotionPlan.update.mock.calls[0][0].data).toMatchObject({
      targets: [first, second],
    });
  });

  it('deduplicates equivalent promos between historical plans but keeps repeats within a plan', async () => {
    const first = {
      clientId: 'first',
      telegramChannelId: 't-1',
      promoId: 'p-1',
      inviteLinkId: 'l-1',
    };
    const second = { ...first, clientId: 'second' };
    const duplicate = { ...first, clientId: 'other-plan' };
    const { service, tx } = setup({
      'plan-1': planRow('plan-1', { targets: [first, second] }),
      'plan-2': planRow('plan-2', { targets: [duplicate] }),
    });
    await service.mergeHistorical('user-1', 'plan-1', 'plan-2');
    expect(tx.crossPromotionPlan.update.mock.calls[0][0].data).toMatchObject({
      targets: [first, second],
    });
  });

  it('keeps different posts using the same channel and link across historical plans', async () => {
    const first = {
      clientId: 'first',
      telegramChannelId: 't-1',
      inviteLinkId: 'l-1',
      customPost: { text: 'One' },
    };
    const second = {
      ...first,
      clientId: 'second',
      customPost: { text: 'Two' },
    };
    const { service, tx } = setup({
      'plan-1': planRow('plan-1', { targets: [first] }),
      'plan-2': planRow('plan-2', { targets: [second] }),
    });
    await service.mergeHistorical('user-1', 'plan-1', 'plan-2');
    expect(tx.crossPromotionPlan.update.mock.calls[0][0].data).toMatchObject({
      targets: [first, second],
    });
  });

  it('combines both plans into the target and deletes the source in one transaction', async () => {
    const { service, tx, prisma } = setup(both());
    const result = (await service.mergeHistorical(
      'user-1',
      'plan-1',
      'plan-2',
    )) as Record<string, unknown>;
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.crossPromotionPlan.delete).toHaveBeenCalledWith({
      where: { id: 'plan-2' },
    });
    const data = tx.crossPromotionPlan.update.mock.calls[0][0].data as Record<
      string,
      unknown
    >;
    expect(tx.crossPromotionPlan.update.mock.calls[0][0]).toMatchObject({
      where: { id: 'plan-1' },
    });
    expect(data).toMatchObject({
      publisherChannelIds: ['ch-b', 'ch-a'],
      partnerChannelIds: ['p-1'],
      targets: [{ telegramChannelId: 't-1', inviteLinkId: 'l-1' }],
      baselineTargetCounters: [
        { inviteLinkId: 'l-1', joinedCount: 1, requestedCount: 0 },
      ],
      baselinePublisherSubscribers: [
        { telegramChannelId: 'ch-a', subscribersCount: 10 },
      ],
      scheduledAt: past(1),
      trackingEndsAt: past(5),
      status: 'COMPLETED',
      nextDueAt: null,
      lastError: null,
    });
    expect(
      (data.placementPostIds as Array<{ managedPostId: string }>).map(
        (p) => p.managedPostId,
      ),
    ).toEqual(['post-plan-1', 'post-plan-2']);
    const post = data.publicationPost as {
      publisherPublications: Array<{ id: string }>;
      publisherPlacements: unknown[];
      partnerPublications: unknown[];
    };
    expect(post.publisherPublications.map((p) => p.id)).toEqual([
      'plan-1:publisherPublications:1',
      'plan-2:publisherPublications:1',
    ]);
    expect(post.publisherPlacements).toHaveLength(2);
    expect(post.partnerPublications).toEqual([]);
    expect(result).toMatchObject({ status: 'COMPLETED' });
  });

  it('keeps trackingEndsAt null when neither plan has one', async () => {
    const { service, tx } = setup({
      'plan-1': planRow('plan-1', { trackingEndsAt: null }),
      'plan-2': planRow('plan-2', { trackingEndsAt: null }),
    });
    await service.mergeHistorical('user-1', 'plan-1', 'plan-2');
    expect(tx.crossPromotionPlan.update.mock.calls[0][0].data).toMatchObject({
      trackingEndsAt: null,
    });
  });

  it.each([
    ['same plan', 'plan-1'],
    ['empty source', ''],
  ])('rejects %s', async (_n, source) => {
    const { service, prisma } = setup(both());
    await expect(
      service.mergeHistorical('user-1', 'plan-1', source),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers not found for a plan of another workspace', async () => {
    const { service, prisma } = setup({
      'plan-1': planRow('plan-1'),
      'plan-2': planRow('plan-2', { workspaceId: 'workspace-2' }),
    });
    prisma.crossPromotionPlan.findFirst.mockImplementation(
      ({ where }: { where: { id: string; workspaceId: string } }) =>
        Promise.resolve(where.id === 'plan-1' ? planRow('plan-1') : null),
    );
    await expect(
      service.mergeHistorical('user-1', 'plan-1', 'plan-2'),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.crossPromotionPlan.findFirst).toHaveBeenCalledWith({
      where: { id: 'plan-2', workspaceId: 'workspace-1' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['not direct', { kind: 'OWN_CHANNELS' }],
    ['cancelled', { status: 'CANCELLED' }],
    ['in the future', { scheduledAt: new Date(Date.now() + 3_600_000) }],
    ['another partner', { advertiserId: 'partner-2' }],
    ['no partner', { advertiserId: null }],
  ])('refuses a source plan that is %s', async (_n, over) => {
    const { service, prisma } = setup({
      'plan-1': planRow('plan-1'),
      'plan-2': planRow('plan-2', over),
    });
    await expect(
      service.mergeHistorical('user-1', 'plan-1', 'plan-2'),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('updates the target by id after locking and reading both plans', async () => {
    const { service, tx } = setup(both());
    await service.mergeHistorical('user-1', 'plan-1', 'plan-2');
    expect(tx.crossPromotionPlan.update.mock.calls[0][0].where).toEqual({
      id: 'plan-1',
    });
  });

  it('reports a temporary update failure without deleting the source or committing', async () => {
    const { service, tx, shape, prisma } = setup(both());
    tx.crossPromotionPlan.update.mockRejectedValueOnce(new Error('conflict'));
    await expect(
      service.mergeHistorical('user-1', 'plan-1', 'plan-2'),
    ).rejects.toThrow('The promotion is busy right now');
    expect(tx.crossPromotionPlan.delete).not.toHaveBeenCalled();
    expect(prisma.committed).toEqual([]);
    expect(shape).not.toHaveBeenCalled();
  });

  it('rolls the update back when deleting the source fails', async () => {
    const { service, tx, shape, prisma } = setup(both());
    tx.crossPromotionPlan.delete.mockRejectedValueOnce(new Error('boom'));
    await expect(
      service.mergeHistorical('user-1', 'plan-1', 'plan-2'),
    ).rejects.toThrow('The promotion is busy right now');
    expect(tx.crossPromotionPlan.update).toHaveBeenCalledTimes(1);
    expect(prisma.committed).toEqual([]);
    expect(shape).not.toHaveBeenCalled();
  });

  it('commits update then delete together on success', async () => {
    const { service, prisma } = setup(both());
    await service.mergeHistorical('user-1', 'plan-1', 'plan-2');
    expect(prisma.committed).toEqual(['update:plan-1', 'delete:plan-2']);
  });
});

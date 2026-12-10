import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';

jest.mock('./cross-promotion-plan-input', () => ({
  ...jest.requireActual<object>('./cross-promotion-plan-input'),
  validatePlanInput: jest.fn().mockResolvedValue({
    links: [],
    publisherChannelIds: ['publisher-1'],
    partnerChannelIds: [],
  }),
}));

const day = 86_400_000;
const past = '2026-01-15T08:00:00.000Z';
const future = new Date(Date.now() + day).toISOString();
const later = new Date(Date.now() + 2 * day).toISOString();
const content = { title: 'Partner post', text: 'Partner content' };
const publication = (id: string, channelId: string, scheduledAt: string) => ({
  id,
  post: content,
  placements: [{ telegramChannelId: channelId, scheduledAt }],
});
const link = (managedPostId: string, publicationId?: string) => ({
  telegramChannelId: 'publisher-1',
  managedPostId,
  ...(publicationId ? { publicationId } : {}),
});

type ManagedPostQuery = {
  where: { id: { in: string[] }; status?: { not: string } };
};

/**
 * The main bug scenario: the first publication was sent, the second one is
 * still scheduled in Telegram, so the plan is saved through updateCompleted.
 */
function historicalPlan(
  secondStatus: string,
  stored: Record<string, unknown> = {},
) {
  const statuses: Record<string, string> = {
    'post-first': 'PUBLISHED',
    'post-second': secondStatus,
  };
  const plan = {
    id: 'plan-1',
    status: 'SCHEDULED',
    scheduledAt: new Date(past),
    updatedAt: new Date(1),
    baselineTargetCounters: [],
    publisherChannelIds: ['publisher-1'],
    publicationPost: {
      ...content,
      publisherPublications: [
        publication('first', 'publisher-1', past),
        publication('second', 'publisher-1', future),
      ],
    },
    placementPostIds: [
      link('post-first', 'first'),
      link('post-second', 'second'),
    ],
    ...stored,
  };
  // The row as the database holds it now; tests may change it concurrently.
  const current = { updatedAt: plan.updatedAt };
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue(plan),
      update: jest.fn(
        ({ where }: { where: { id: string; updatedAt?: Date } }) => {
          if (where.updatedAt && where.updatedAt !== current.updatedAt)
            return Promise.reject(
              new Prisma.PrismaClientKnownRequestError('Record not found', {
                code: 'P2025',
                clientVersion: 'test',
              }),
            );
          return Promise.resolve(plan);
        },
      ),
    },
    telegramManagedPost: {
      findMany: jest.fn(({ where }: ManagedPostQuery) =>
        Promise.resolve(
          where.id.in
            .filter((id) => statuses[id] !== where.status?.not)
            .map((id) => ({ id, telegramRemoteStatus: 'NONE' })),
        ),
      ),
    },
  };
  const service = new CrossPromotionPlansService(
    prisma as never,
    {
      resolveWorkspaceIdForUser: () => Promise.resolve('workspace-1'),
    } as never,
    { shape: (_: string, row: unknown) => Promise.resolve(row) } as never,
    {} as never,
    {} as never,
  );
  const save = (publisherPublications: ReturnType<typeof publication>[]) =>
    service.updateCompleted('user-1', 'plan-1', {
      kind: 'DIRECT_MUTUAL',
      title: 'Mentor ↔ Partner',
      publisherChannelIds: ['publisher-1'],
      partnerChannelIds: [],
      targets: [],
      scheduledAt: past,
      publicationPost: { ...content, publisherPublications },
    } as never);
  return { save, prisma, current };
}

const first = publication('first', 'publisher-1', past);

describe('updateCompleted keeps unsent publications in Telegram', () => {
  it.each(['SCHEDULED', 'PUBLISHING', 'FAILED'])(
    'refuses to move a %s publication only in the database',
    async (status) => {
      const { save, prisma } = historicalPlan(status);

      await expect(
        save([first, publication('second', 'publisher-1', later)]),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['removing', [first]],
    [
      'switching the channel of',
      [first, publication('second', 'publisher-2', future)],
    ],
    ['renaming', [first, publication('renamed', 'publisher-1', future)]],
    [
      'adding a future publication next to',
      [
        first,
        publication('second', 'publisher-1', future),
        publication('third', 'publisher-1', later),
      ],
    ],
  ])('refuses %s an unsent publication', async (_, publications) => {
    const { save, prisma } = historicalPlan('SCHEDULED');

    await expect(save(publications)).rejects.toThrow(BadRequestException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it('refuses a move when the Telegram post of the slot cannot be identified', async () => {
    const { save, prisma } = historicalPlan('PUBLISHED', {
      placementPostIds: [link('post-first'), link('post-second')],
    });

    await expect(
      save([first, publication('second', 'publisher-1', later)]),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      'legacy placements',
      {
        ...content,
        publisherPlacements: [
          { telegramChannelId: 'publisher-1', scheduledAt: future },
        ],
      },
      future,
    ],
    ['the oldest plan format', { ...content }, past],
  ])('maps the implicit publication of %s', async (_, publicationPost, at) => {
    const plan = () =>
      historicalPlan('SCHEDULED', {
        publicationPost,
        placementPostIds: [link('post-second')],
      });

    // The editor sends the implicit publication with its own id.
    await expect(
      plan().save([publication('editor-id', 'publisher-1', at)]),
    ).resolves.toBeDefined();
    await expect(
      plan().save([publication('editor-id', 'publisher-1', later)]),
    ).rejects.toThrow(BadRequestException);
  });

  it('still corrects the recorded time of a sent publication', async () => {
    const { save, prisma } = historicalPlan('SCHEDULED');
    const corrected = '2026-01-15T09:30:00.000Z';

    await save([
      publication('first', 'publisher-1', corrected),
      publication('second', 'publisher-1', future),
    ]);

    expect(prisma.crossPromotionPlan.update).toHaveBeenCalledTimes(1);
  });

  it('refuses a save when the plan changed after it was checked', async () => {
    const { save, prisma, current } = historicalPlan('SCHEDULED');
    // A concurrent Telegram reschedule rewrites the plan between the check
    // and this write.
    prisma.telegramManagedPost.findMany.mockImplementationOnce(() => {
      current.updatedAt = new Date(2);
      return Promise.resolve([]);
    });

    await expect(
      save([
        publication('first', 'publisher-1', '2026-01-15T09:30:00.000Z'),
        publication('second', 'publisher-1', future),
      ]),
    ).rejects.toThrow(ConflictException);
  });
});

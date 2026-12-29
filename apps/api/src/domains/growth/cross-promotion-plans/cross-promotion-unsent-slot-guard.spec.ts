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
const publication = (
  id: string,
  channelId: string,
  scheduledAt: string,
  deleteAt?: string,
) => ({
  id,
  post: content,
  placements: [{ telegramChannelId: channelId, scheduledAt, deleteAt }],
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
  otherStatuses: Record<string, string> = {},
) {
  const statuses: Record<string, string> = {
    'post-first': 'PUBLISHED',
    'post-second': secondStatus,
    ...otherStatuses,
  };
  const plan = {
    id: 'plan-1',
    status: 'SCHEDULED',
    scheduledAt: new Date(past),
    updatedAt: new Date(1),
    revision: 1,
    claimType: 'ADDITION', claimToken: 'test-token',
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
  const current = { updatedAt: plan.updatedAt, revision: plan.revision };
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue(plan),
      // Like the database: every condition in `where` must hold.
      update: jest.fn(
        ({
          where,
        }: {
          where: { id: string; updatedAt?: Date; revision?: number };
        }) => {
          if (
            (where.updatedAt &&
              where.updatedAt.getTime() !== current.updatedAt.getTime()) ||
            (where.revision !== undefined &&
              where.revision !== current.revision)
          )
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
  const save = (
    publisherPublications: ReturnType<typeof publication>[],
    addedLinks: ReturnType<typeof link>[] = [],
    claimed = true,
  ) =>
    service.updateCompleted('user-1', 'plan-1', {
      kind: 'DIRECT_MUTUAL',
      title: 'Mentor ↔ Partner',
      publisherChannelIds: ['publisher-1'],
      partnerChannelIds: [],
      targets: [],
      scheduledAt: past,
      publicationPost: { ...content, publisherPublications },
    } as never, {
      links: addedLinks,
      ...(claimed && addedLinks.length > 0 && { claim: { previousStatus: 'SCHEDULED' as const, revision: 1, token: 'test-token' } }),
    });
  return { save, prisma, current, service };
}

const first = publication('first', 'publisher-1', past);

describe('updateCompleted keeps unsent publications in Telegram', () => {

  it('refuses to record a scheduled post after another request takes the claim', async () => {
    const { save, prisma } = historicalPlan('SCHEDULED', {
      status: 'RESCHEDULING', claimToken: 'new-owner',
    });
    await expect(save([first, publication('new', 'publisher-1', future)], [link('new-post', 'new')]))
      .rejects.toMatchObject({ response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' } });
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it.each(['move', 'remove', 'edit'])(
    'preflights an added slot with an unsafe %s before scheduling',
    async (change) => {
      const { service } = historicalPlan('SCHEDULED', {
        status: 'RESCHEDULING',
      });
      const existing = publication('second', 'publisher-1', future);
      const changed =
        change === 'move'
          ? publication('second', 'publisher-1', later)
          : { ...existing, post: { ...content, text: 'Changed' } };
      const added = publication('third', 'publisher-1', later);
      const dto = {
        kind: 'DIRECT_MUTUAL',
        title: 'Promotion',
        publisherChannelIds: ['publisher-1'],
        partnerChannelIds: [],
        targets: [],
        scheduledAt: past,
        publicationPost: {
          ...content,
          publisherPublications: [
            first,
            ...(change === 'remove' ? [] : [changed]),
            added,
          ],
        },
      };
      await expect(
        service.preflightAddition(
          'user-1',
          'plan-1',
          dto as never,
          { previousStatus: 'SCHEDULED', revision: 1, token: 'test-token' },
          [{ publicationId: 'third', placement: added.placements[0] }],
        ),
      ).rejects.toThrow(BadRequestException);
    },
  );

  it('preflights a future addition when existing slots are unchanged', async () => {
    const { service } = historicalPlan('SCHEDULED', { status: 'RESCHEDULING' });
    const added = publication('third', 'publisher-1', later);
    const dto = {
      kind: 'DIRECT_MUTUAL',
      title: 'Promotion',
      publisherChannelIds: ['publisher-1'],
      partnerChannelIds: [],
      targets: [],
      scheduledAt: past,
      publicationPost: {
        ...content,
        publisherPublications: [
          first,
          publication('second', 'publisher-1', future),
          added,
        ],
      },
    };
    await expect(
      service.preflightAddition(
        'user-1',
        'plan-1',
        dto as never,
        { previousStatus: 'SCHEDULED', revision: 1, token: 'test-token' },
        [{ publicationId: 'third', placement: added.placements[0] }],
      ),
    ).resolves.toBeUndefined();
  });

  it('refuses preflight when the addition claim is no longer current', async () => {
    const { service, prisma } = historicalPlan('SCHEDULED');
    prisma.crossPromotionPlan.findFirst.mockResolvedValueOnce(null as never);

    await expect(
      service.preflightAddition(
        'user-1',
        'plan-1',
        {} as never,
        { previousStatus: 'SCHEDULED', revision: 1, token: 'test-token' },
        [],
      ),
    ).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_PLAN_CHANGED' },
    });
  });

  it.each(['SCHEDULED', 'PUBLISHING', 'FAILED'])(
    'does not silently save edited text for a %s publication',
    async (status) => {
      const { save, prisma } = historicalPlan(status);
      const edited = {
        ...publication('second', 'publisher-1', future),
        post: { ...content, text: 'Edited partner content' },
      };

      await expect(save([first, edited])).rejects.toThrow(BadRequestException);
      expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
    },
  );

  it('refuses edited future text when its post binding is missing', async () => {
    const { save, prisma } = historicalPlan('SCHEDULED', {
      placementPostIds: [link('post-first', 'first')],
    });
    const edited = {
      ...publication('second', 'publisher-1', future),
      post: { ...content, text: 'Edited partner content' },
    };

    await expect(save([first, edited])).rejects.toThrow(BadRequestException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it('saves corrected text for a historical slot without a Telegram post', async () => {
    const second = publication('second', 'publisher-1', past);
    const { save, prisma } = historicalPlan('FAILED', {
      publicationPost: { ...content, publisherPublications: [first, second] },
      placementPostIds: [link('post-first', 'first')],
    });
    const edited = { ...second, post: { ...content, text: 'Changed' } };

    await expect(save([first, edited])).resolves.toBeDefined();
    expect(prisma.crossPromotionPlan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          publicationPost: expect.objectContaining({
            publisherPublications: expect.arrayContaining([edited]),
          }),
        }),
      }),
    );
  });

  it.each([
    ['title', { title: 'Other title' }],
    ['media', { imageUrls: ['https://example.com/a.png'] }],
    ['buttons', { buttonRows: [[{ text: 'Go', url: 'https://t.me/x' }]] }],
  ])('refuses a changed %s of a post Telegram still holds', async (_name, change) => {
    const { save } = historicalPlan('SCHEDULED');
    const edited = { ...publication('second', 'publisher-1', future), post: { ...content, ...change } };

    await expect(save([first, edited])).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_UNSENT_SLOT_CHANGE' },
    });
  });

  it('allows a text correction to a published publication', async () => {
    const { save } = historicalPlan('SCHEDULED');
    const corrected = {
      ...first,
      post: { ...content, text: 'Corrected history' },
    };

    await expect(
      save([corrected, publication('second', 'publisher-1', future)]),
    ).resolves.toBeDefined();
  });

  it('refuses edited text on an implicit legacy unsent publication', async () => {
    const { save, prisma } = historicalPlan('SCHEDULED', {
      publicationPost: { ...content },
      placementPostIds: [link('post-second')],
    });
    const edited = {
      ...publication('editor-id', 'publisher-1', past),
      post: { ...content, text: 'Edited legacy text' },
    };

    await expect(save([edited])).rejects.toThrow(BadRequestException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it('refuses adding an unscheduled post through a metadata save on an explicitly empty plan', async () => {
    const { save, prisma } = historicalPlan('SCHEDULED', {
      publicationPost: { ...content, publisherPublications: [], publisherPlacements: [] },
      placementPostIds: [],
    });
    await expect(save([publication('new', 'publisher-1', future)])).rejects.toMatchObject({
      response: { code: 'CROSS_PROMOTION_UNSENT_SLOT_CHANGE' },
    });
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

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

  it('checks every post that may belong to the slot when links carry no id', async () => {
    const unlabelled = {
      placementPostIds: [link('post-first'), link('post-second')],
    };
    const moved = [first, publication('second', 'publisher-1', later)];

    const unsent = historicalPlan('SCHEDULED', unlabelled);
    await expect(unsent.save(moved)).rejects.toThrow(BadRequestException);
    expect(unsent.prisma.crossPromotionPlan.update).not.toHaveBeenCalled();

    // Every post that could be the slot's was sent: a history correction.
    const sent = historicalPlan('PUBLISHED', unlabelled);
    await expect(sent.save(moved)).resolves.toBeDefined();
  });

  it('checks the exact instants that will be written, seconds included', async () => {
    // The unsent post goes out at :30; the editor shows the minute only.
    const exact = new Date(
      Date.parse(future) - (Date.parse(future) % 60_000) + 30_000,
    );
    const shown = new Date(exact.getTime() - 30_000).toISOString();
    const { save, prisma } = historicalPlan('SCHEDULED', {
      publicationPost: {
        ...content,
        publisherPublications: [
          first,
          publication('second', 'publisher-1', exact.toISOString()),
        ],
      },
    });

    // A deadline after the shown minute, but before the real publication.
    const beforeRelease = new Date(exact.getTime() - 15_000).toISOString();
    await expect(
      save([first, publication('second', 'publisher-1', shown, beforeRelease)]),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it('refuses to move a scheduled publication of a combined history plan', async () => {
    // Two historical plans with the same partner; the second one still has a
    // scheduled publication. Combining renames publication ids with a plan
    // prefix while the stored Telegram links keep the original ids.
    const plan = (id: string, publications: unknown[], links: unknown[]) => ({
      id,
      kind: 'DIRECT_MUTUAL',
      status: 'COMPLETED',
      advertiserId: 'partner-1',
      scheduledAt: new Date(past),
      trackingEndsAt: null,
      publisherChannelIds: ['publisher-1'],
      partnerChannelIds: [],
      targets: [],
      baselineTargetCounters: [],
      baselinePublisherSubscribers: [],
      publicationPost: { ...content, publisherPublications: publications },
      placementPostIds: links,
    });
    const plans = [
      plan('plan-1', [first], [link('post-first', 'first')]),
      plan(
        'plan-2',
        [
          publication('early', 'publisher-1', past),
          publication('second', 'publisher-1', future),
        ],
        [link('post-early', 'early'), link('post-second', 'second')],
      ),
    ];
    let combined: Record<string, unknown> = {};
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'plan' }]),
      crossPromotionPlan: {
        findFirst: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(plans.find((item) => item.id === where.id)),
        ),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          combined = { ...plans[0], ...data };
          return Promise.resolve(combined);
        }),
        delete: jest.fn(() => Promise.resolve()),
      },
    };
    const merging = new CrossPromotionPlansService(
      {
        crossPromotionPlan: {
          findFirst: jest.fn(({ where }: { where: { id: string } }) =>
            Promise.resolve(plans.find((item) => item.id === where.id)),
          ),
        },
        $transaction: (run: (client: typeof tx) => unknown) => run(tx),
      } as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve('workspace-1'),
      } as never,
      { shape: (_: string, row: unknown) => Promise.resolve(row) } as never,
      {} as never,
      {} as never,
    );
    await merging.mergeHistorical('user-1', 'plan-1', 'plan-2');
    const mergedPost = combined.publicationPost as {
      publisherPublications: ReturnType<typeof publication>[];
    };

    const { save, prisma } = historicalPlan(
      'SCHEDULED',
      {
        publicationPost: combined.publicationPost,
        placementPostIds: combined.placementPostIds,
      },
      { 'post-early': 'PUBLISHED' },
    );
    // The editor sends the combined plan back with one time moved.
    const moved = mergedPost.publisherPublications.map((item) =>
      item.id === 'plan-2:second'
        ? publication(item.id, 'publisher-1', later)
        : item,
    );

    await expect(save(moved)).rejects.toThrow(BadRequestException);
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
      current.revision += 1;
      return Promise.resolve([]);
    });

    await expect(
      save([
        publication('first', 'publisher-1', '2026-01-15T09:30:00.000Z'),
        publication('second', 'publisher-1', future),
      ]),
    ).rejects.toThrow(ConflictException);
  });
  it('refuses a save that raced a write in the same millisecond', async () => {
    const { save, prisma, current } = historicalPlan('SCHEDULED');
    // Two Prisma writes in one millisecond share updatedAt; only the
    // trigger-maintained revision tells them apart.
    prisma.telegramManagedPost.findMany.mockImplementationOnce(() => {
      current.revision += 1;
      return Promise.resolve([]);
    });

    await expect(
      save([
        publication('first', 'publisher-1', '2026-01-15T09:30:00.000Z'),
        publication('second', 'publisher-1', future),
      ]),
    ).rejects.toThrow(ConflictException);
  });

  it('never overwrites a plan whose Telegram change is running', async () => {
    const { save, prisma } = historicalPlan('SCHEDULED', {
      status: 'RESCHEDULING',
    });

    await expect(
      save([first, publication('second', 'publisher-1', future)]),
    ).rejects.toThrow(ConflictException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      'before its own publication',
      future,
      new Date(Date.parse(future) - 1).toISOString(),
    ],
    ['in the past for an unsent post', future, '2026-01-20T08:00:00.000Z'],
  ])('refuses an auto-delete %s', async (_, at, deleteAt) => {
    const { save, prisma } = historicalPlan('SCHEDULED');

    await expect(
      save([first, publication('second', 'publisher-1', at, deleteAt)]),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it('refuses an earlier deadline that is already past for an unsent post', async () => {
    // The second post failed at its time and can still be retried.
    const overdue = '2026-01-16T08:00:00.000Z';
    const { save, prisma } = historicalPlan('FAILED', {
      publicationPost: {
        ...content,
        publisherPublications: [
          first,
          publication('second', 'publisher-1', overdue),
        ],
      },
    });

    await expect(
      save([
        first,
        publication(
          'second',
          'publisher-1',
          overdue,
          '2026-01-20T08:00:00.000Z',
        ),
      ]),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it('refuses a save where one key names two slots', async () => {
    const { save, prisma } = historicalPlan('SCHEDULED');

    await expect(
      save([
        first,
        publication('second', 'publisher-1', later),
        // The stored copy last: a key map would keep only this one.
        publication('second', 'publisher-1', future),
      ]),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it.each(['SCHEDULED', 'PUBLISHED'])(
    'refuses a move when two exact links name one slot (second post %s)',
    async (status) => {
      // A stale link to a sent post precedes the link to the second one.
      const { save, prisma } = historicalPlan(status, {
        placementPostIds: [
          link('post-first', 'first'),
          link('post-first', 'second'),
          link('post-second', 'second'),
        ],
      });

      await expect(
        save([first, publication('second', 'publisher-1', later)]),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
    },
  );

  it('keeps the exact stored time when the editor rounds it to minutes', async () => {
    const stored = new Date(
      Date.parse(future) - (Date.parse(future) % 60_000) + 17_000,
    );
    const rounded = new Date(stored.getTime() - 17_000).toISOString();
    const { save, prisma } = historicalPlan('SCHEDULED', {
      publicationPost: {
        ...content,
        publisherPublications: [
          publication('first', 'publisher-1', past),
          publication('second', 'publisher-1', stored.toISOString()),
        ],
      },
    });

    await save([
      publication('first', 'publisher-1', '2026-01-15T09:30:00.000Z'),
      publication('second', 'publisher-1', rounded),
    ]);

    const [{ data }] = prisma.crossPromotionPlan.update.mock
      .calls[0] as unknown as [
      {
        data: {
          publicationPost: {
            publisherPublications: Array<{
              placements: Array<{ scheduledAt: string }>;
            }>;
          };
        };
      },
    ];
    expect(
      data.publicationPost.publisherPublications[1].placements[0].scheduledAt,
    ).toBe(stored.toISOString());
  });

  it('saves a precise correction of a sent publication, seconds included', async () => {
    // Sent at 08:00:30; the caller corrects it to 08:00:45, not a rounding.
    const sentAt = '2026-01-15T08:00:30.000Z';
    const corrected = '2026-01-15T08:00:45.000Z';
    const { save, prisma } = historicalPlan('SCHEDULED', {
      publicationPost: {
        ...content,
        publisherPublications: [
          publication('first', 'publisher-1', sentAt),
          publication('second', 'publisher-1', future),
        ],
      },
    });

    await save([
      publication('first', 'publisher-1', corrected),
      publication('second', 'publisher-1', future),
    ]);

    const [{ data }] = prisma.crossPromotionPlan.update.mock
      .calls[0] as unknown as [
      {
        data: {
          publicationPost: {
            publisherPublications: Array<{
              placements: Array<{ scheduledAt: string }>;
            }>;
          };
        };
      },
    ];
    expect(
      data.publicationPost.publisherPublications[0].placements[0].scheduledAt,
    ).toBe(corrected);
  });

  it('refuses a precise seconds change of an unsent publication', async () => {
    const exact = new Date(
      Date.parse(future) - (Date.parse(future) % 60_000) + 30_000,
    );
    const { save, prisma } = historicalPlan('SCHEDULED', {
      publicationPost: {
        ...content,
        publisherPublications: [
          first,
          publication('second', 'publisher-1', exact.toISOString()),
        ],
      },
    });

    await expect(
      save([
        first,
        publication(
          'second',
          'publisher-1',
          new Date(exact.getTime() + 15_000).toISOString(),
        ),
      ]),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a deadline',
      (value: string) => publication('second', 'publisher-1', future, value),
    ],
    [
      'a publication time',
      (value: string) => publication('second', 'publisher-1', value),
    ],
  ])('refuses %s that is not a valid date', async (_, slot) => {
    const { save, prisma } = historicalPlan('PUBLISHED');

    await expect(save([first, slot('next Tuesday')])).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
  });

  describe('a partner post added to a plan that already started', () => {
    const third = publication('third', 'publisher-1', later);
    const newLink = link('post-third', 'third');

    it('refuses the new slot while no Telegram post was scheduled for it', async () => {
      const { save, prisma } = historicalPlan('SCHEDULED');

      await expect(
        save([first, publication('second', 'publisher-1', future), third]),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
    });

    it('records the new slot with its scheduled post and keeps the others untouched', async () => {
      const { save, prisma } = historicalPlan('SCHEDULED', { status: 'RESCHEDULING' });

      await save(
        [first, publication('second', 'publisher-1', future), third],
        [newLink],
      );

      const { data } = prisma.crossPromotionPlan.update.mock.calls[0][0] as unknown as {
        data: { placementPostIds: unknown[]; status: string };
      };
      expect(data.placementPostIds).toEqual([
        link('post-first', 'first'),
        link('post-second', 'second'),
        newLink,
      ]);
      expect(data.status).toBe('ACTIVE');
    });

    it('still refuses moving an unsent publication in the same save', async () => {
      const { save, prisma } = historicalPlan('SCHEDULED', { status: 'RESCHEDULING' });

      await expect(
        save(
          [first, publication('second', 'publisher-1', later), third],
          [newLink],
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
    });

    it('never records posts for a claim the plan no longer holds', async () => {
      const { save, prisma } = historicalPlan('SCHEDULED', { status: 'RESCHEDULING', revision: 2 });

      await expect(
        save([first, publication('second', 'publisher-1', future), third], [newLink]),
      ).rejects.toThrow(ConflictException);
      expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
    });

    it('does not excuse a new slot the scheduled post does not belong to', async () => {
      const { save, prisma } = historicalPlan('SCHEDULED', { status: 'RESCHEDULING' });

      await expect(
        save(
          [first, publication('second', 'publisher-1', future), third],
          [link('post-other', 'other')],
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.crossPromotionPlan.update).not.toHaveBeenCalled();
    });

    it('reports exactly the new future slots of a started plan', async () => {
      const { service } = historicalPlan('SCHEDULED');

      const added = await service.unsentAdditions('user-1', 'plan-1', {
        publisherChannelIds: ['publisher-1'],
        scheduledAt: past,
        publicationPost: {
          ...content,
          publisherPublications: [
            first,
            publication('second', 'publisher-1', future),
            third,
            publication('fourth', 'publisher-1', past),
          ],
        },
      } as never);

      expect(added.map((slot) => slot.publicationId)).toEqual(['third']);
    });

    it('reports no additions for a plan that has not started, so the save names its own refusal', async () => {
      const dto = {
        publisherChannelIds: ['publisher-1'],
        scheduledAt: past,
        publicationPost: {
          ...content,
          publisherPublications: [
            first,
            publication('second', 'publisher-1', future),
            third,
          ],
        },
      } as never;
      for (const stored of [
        { status: 'DRAFT' },
        { status: 'SCHEDULED', scheduledAt: new Date(future) },
      ]) {
        const { service } = historicalPlan('SCHEDULED', stored);
        expect(await service.unsentAdditions('user-1', 'plan-1', dto)).toEqual([]);
      }
    });

    it('refuses with a translatable code, not a bare message', async () => {
      const { save } = historicalPlan('SCHEDULED');

      await expect(
        save([first, publication('second', 'publisher-1', later)]),
      ).rejects.toMatchObject({
        response: { code: 'CROSS_PROMOTION_UNSENT_SLOT_CHANGE' },
      });
    });
  });
});

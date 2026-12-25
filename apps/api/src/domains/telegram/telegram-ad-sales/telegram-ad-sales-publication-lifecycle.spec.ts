import {
  assertPlacementTransition,
  schedulePlacement,
} from './telegram-ad-sales-publication-lifecycle';

const AT = new Date('2026-12-25T12:00:00Z');

function setup(managedPost: Record<string, unknown> = {}) {
  const scheduleManagedPost = jest.fn();
  const update = jest.fn().mockResolvedValue({ id: 'p1' });
  const post: Record<string, unknown> = {
    id: 'm1',
    workspaceId: 'w1',
    status: 'SCHEDULED',
    scheduledAt: AT,
    scheduleTargetAt: null,
    deliveryClaimOwner: null,
    ...managedPost,
  };
  const operations = {
    workspace: jest.fn().mockResolvedValue('w1'),
    getSaleDetails: jest.fn().mockResolvedValue({
      id: 's1',
      status: 'IN_PROGRESS',
      placements: [
        {
          id: 'p1',
          status: 'RESERVED',
          managedPostId: 'm1',
          telegramChannelId: 'c1',
          scheduledAt: AT,
        },
      ],
    }),
    assertPlacementTransition: (...args: [never, never]) =>
      assertPlacementTransition(null, ...args),
    telegramManagedPostPublicationService: { scheduleManagedPost },
    prisma: {
      telegramManagedPost: {
        findFirst: ({ where }: { where: Record<string, unknown> }) => {
          const matches = Object.entries(where).every(
            ([field, value]) => String(post[field]) === String(value),
          );
          return Promise.resolve(matches ? { id: post.id } : null);
        },
      },
      telegramAdSalePlacement: { update },
    },
    botConfirmation: { sendScheduledOnce: jest.fn().mockResolvedValue(null) },
    mapPlacement: (value: unknown) => value,
    appendPlacementFinancials: (value: unknown) => value,
  };
  const schedule = (scheduledAt?: string) =>
    schedulePlacement(operations as never, 'u1', 's1', 'p1', { scheduledAt });
  return { schedule, scheduleManagedPost, update };
}

describe('schedulePlacement', () => {
  it('only marks a placement whose post already waits for that time', async () => {
    const { schedule, scheduleManagedPost, update } = setup();

    await schedule(AT.toISOString());

    expect(scheduleManagedPost).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SCHEDULED',
          scheduledManagedAt: AT,
        }),
      }),
    );
  });

  it.each([
    ['the post is a draft', { status: 'DRAFT', scheduledAt: null }],
    [
      'the post waits for another time',
      { scheduledAt: new Date('2026-12-26T12:00:00Z') },
    ],
    [
      'the post is being moved to another time',
      { scheduleTargetAt: new Date('2026-12-26T12:00:00Z') },
    ],
    // For example a cancellation that is removing the scheduled message.
    [
      'another operation holds the post',
      { deliveryClaimOwner: 'native-cancel' },
    ],
  ])('schedules the post when %s', async (_name, managedPost) => {
    const { schedule, scheduleManagedPost } = setup(managedPost);

    await schedule(AT.toISOString());

    expect(scheduleManagedPost).toHaveBeenCalledWith('u1', 'c1', 'm1', {
      scheduledAt: AT.toISOString(),
      longTextMode: undefined,
    });
  });
});

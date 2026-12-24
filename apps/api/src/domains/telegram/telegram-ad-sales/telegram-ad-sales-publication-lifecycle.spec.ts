import { schedulePlacement } from './telegram-ad-sales-publication-lifecycle';

const AT = new Date('2026-12-25T12:00:00Z');

function setup(
  placement: Record<string, unknown> = {},
  managedPost: Record<string, unknown> = {},
) {
  const scheduleManagedPost = jest.fn();
  const update = jest.fn().mockResolvedValue({ id: 'p1' });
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
          managedPost: { status: 'SCHEDULED', scheduledAt: AT, ...managedPost },
          ...placement,
        },
      ],
    }),
    assertPlacementTransition: jest.fn(),
    telegramManagedPostPublicationService: { scheduleManagedPost },
    prisma: { telegramAdSalePlacement: { update } },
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
    ['the post is a draft', {}, { status: 'DRAFT', scheduledAt: null }],
    [
      'the post waits for another time',
      {},
      { scheduledAt: new Date('2026-12-26T12:00:00Z') },
    ],
    // A repeated action on a scheduled placement still reaches the post.
    ['the placement is already marked', { status: 'SCHEDULED' }, {}],
  ])('schedules the post when %s', async (_name, placement, managedPost) => {
    const { schedule, scheduleManagedPost } = setup(placement, managedPost);

    await schedule(AT.toISOString());

    expect(scheduleManagedPost).toHaveBeenCalledWith('u1', 'c1', 'm1', {
      scheduledAt: AT.toISOString(),
      longTextMode: undefined,
    });
  });
});

import { BadRequestException } from '@nestjs/common';
import { CrossPromotionPublicationTimeService } from './cross-promotion-publication-time.service';

const hour = 3_600_000;
const at = (offset: number) => new Date(Date.now() + offset).toISOString();

function publication(id: string, channelId: string, scheduledAt: string) {
  return {
    id,
    post: { title: id, text: `${id} text`, imageUrls: [], buttonRows: [] },
    placements: [{ telegramChannelId: channelId, scheduledAt }],
  };
}

function setup(options: { firstStatus?: string; secondStatus?: string } = {}) {
  const firstAt = at(10 * 60_000);
  const secondAt = at(5 * hour);
  const publicationPost = {
    title: 'VP',
    text: '',
    imageUrls: [],
    buttonRows: [],
    publisherPublications: [
      publication('publisher-1', 'channel-1', firstAt),
      publication('publisher-2', 'channel-1', secondAt),
    ],
  };
  const row: Record<string, unknown> = {
    id: 'plan-1',
    workspaceId: 'workspace-1',
    status: 'SCHEDULED',
    scheduledAt: new Date(firstAt),
    nextDueAt: new Date(firstAt),
    publicationPost,
    placementPostIds: [
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'post-1',
        publicationId: 'publisher-1',
      },
      {
        telegramChannelId: 'channel-1',
        managedPostId: 'post-2',
        publicationId: 'publisher-2',
      },
    ],
  };
  const statuses: Record<string, string> = {
    'post-1': options.firstStatus ?? 'SCHEDULED',
    'post-2': options.secondStatus ?? 'SCHEDULED',
  };
  const prisma = {
    crossPromotionPlan: {
      findFirst: jest.fn(() => Promise.resolve({ ...row })),
      updateMany: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        Object.assign(row, data);
        return Promise.resolve({ count: 1 });
      }),
    },
    telegramManagedPost: {
      findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          where.id.in.map((id) => ({
            id,
            status: statuses[id],
            telegramChannelId: 'channel-1',
          })),
        ),
      ),
      count: jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          where.id.in.filter((id) => statuses[id] === 'PUBLISHED').length,
        ),
      ),
    },
  };
  const plans = {
    claimRescheduling: jest.fn(() => {
      row.status = 'RESCHEDULING';
      return Promise.resolve();
    }),
  };
  const telegram = { scheduleManagedPost: jest.fn().mockResolvedValue({}) };
  const service = new CrossPromotionPublicationTimeService(
    prisma as never,
    {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    } as never,
    {
      shape: jest.fn((_workspaceId: string, value: unknown) =>
        Promise.resolve(value),
      ),
    } as never,
    plans as never,
    telegram as never,
  );
  const moveFirst = (offset: number) => ({
    kind: 'DIRECT_MUTUAL' as const,
    title: 'VP',
    publisherChannelIds: ['channel-1'],
    partnerChannelIds: [],
    targets: [],
    scheduledAt: firstAt,
    publicationPost: {
      ...publicationPost,
      publisherPublications: [
        publication('publisher-1', 'channel-1', at(offset)),
        publication('publisher-2', 'channel-1', secondAt),
      ],
    },
  });
  return { service, row, telegram, plans, moveFirst, secondAt };
}

const storedTime = (row: Record<string, unknown>, index: number) =>
  (
    row.publicationPost as {
      publisherPublications: { placements: { scheduledAt: string }[] }[];
    }
  ).publisherPublications[index].placements[0].scheduledAt;

describe('CrossPromotionPublicationTimeService', () => {
  it('reschedules only the moved publication in Telegram before saving its time', async () => {
    const { service, row, telegram, moveFirst, secondAt } = setup();
    const dto = moveFirst(40 * 60_000);
    const newAt =
      dto.publicationPost.publisherPublications[0].placements[0].scheduledAt;

    await service.move('user-1', 'plan-1', dto);

    expect(telegram.scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(telegram.scheduleManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'post-1',
      { scheduledAt: newAt },
    );
    expect(storedTime(row, 0)).toBe(newAt);
    expect(storedTime(row, 1)).toBe(secondAt);
    expect(row).toMatchObject({ status: 'SCHEDULED', lastError: null });
    expect((row.scheduledAt as Date).toISOString()).toBe(newAt);
  });

  it('returns the Telegram error and keeps the old time in the plan', async () => {
    const { service, row, telegram, moveFirst } = setup();
    const oldAt = storedTime(row, 0);
    telegram.scheduleManagedPost.mockRejectedValueOnce(new Error('FLOOD_WAIT'));

    await expect(
      service.move('user-1', 'plan-1', moveFirst(40 * 60_000)),
    ).rejects.toThrow('FLOOD_WAIT');

    expect(storedTime(row, 0)).toBe(oldAt);
    expect(row).toMatchObject({ status: 'SCHEDULED', lastError: 'FLOOD_WAIT' });
  });

  it('rejects a move to the past or of a sent post before any Telegram call', async () => {
    const past = setup();
    await expect(
      past.service.move('user-1', 'plan-1', past.moveFirst(-60_000)),
    ).rejects.toBeInstanceOf(BadRequestException);
    const sent = setup({ firstStatus: 'PUBLISHED' });
    await expect(
      sent.service.move('user-1', 'plan-1', sent.moveFirst(40 * 60_000)),
    ).rejects.toBeInstanceOf(BadRequestException);
    for (const { telegram, plans } of [past, sent]) {
      expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
      expect(plans.claimRescheduling).not.toHaveBeenCalled();
    }
  });

  it('does nothing in Telegram when no publication time changed', async () => {
    const { service, row, telegram, plans, moveFirst } = setup();
    const unchanged = {
      ...moveFirst(0),
      publicationPost: row.publicationPost as never,
    };

    await service.move('user-1', 'plan-1', unchanged);

    expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
    expect(plans.claimRescheduling).not.toHaveBeenCalled();
  });

  it('refuses a metadata-only save that would change an unsent publication time', async () => {
    const { service, telegram, moveFirst } = setup();
    await expect(
      service.assertNoUnsentTimeChange(
        'user-1',
        'plan-1',
        moveFirst(40 * 60_000),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(telegram.scheduleManagedPost).not.toHaveBeenCalled();
  });

  it('still allows correcting the recorded time of an already sent publication', async () => {
    const { service, moveFirst } = setup({ firstStatus: 'PUBLISHED' });
    await expect(
      service.assertNoUnsentTimeChange('user-1', 'plan-1', moveFirst(-hour)),
    ).resolves.toBeUndefined();
  });
});

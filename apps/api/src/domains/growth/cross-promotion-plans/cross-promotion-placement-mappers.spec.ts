import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { CreateCrossPromotionPlanDto } from './dto';
import { CrossPromotionPlanPlacementStore } from './cross-promotion-plan-placement.store';

const slot = (channel: string, time: string) => ({
  telegramChannelId: channel,
  scheduledAt: time,
});
const publication = (id: string, time: string) => ({
  id,
  placements: [slot('c1', time), slot('c2', time)],
});
const linked = (publicationId: string, channel: string, post: string) => ({
  publicationId,
  telegramChannelId: channel,
  managedPostId: post,
});

/** A started plan with two partner posts; `update` echoes the written data. */
function setup() {
  const row = {
    status: 'ACTIVE',
    revision: 2,
    publicationPost: {
      title: 'Old',
      publisherPublications: [
        publication('p1', 'old'),
        publication('p2', 'old'),
      ],
    },
    placementPostIds: [
      linked('p1', 'c1', 'a'),
      linked('p1', 'c2', 'b'),
      linked('p2', 'c1', 'c'),
    ],
  };
  const update = jest.fn(({ data }: { data: object }) => Promise.resolve(data));
  const updateHeld = jest.fn(({ data }: { data: object }) =>
    Promise.resolve([data]),
  );
  const posts = ['a', 'b', 'c'].map((id, index) => ({
    id,
    status: index === 1 ? 'PUBLISHING' : 'DRAFT',
    telegramMessageIds: [],
    telegramScheduledMessageIds: id === 'c' ? [7] : [],
    telegramRemoteStatus: id === 'a' ? 'AUTO_DELETED' : null,
  }));
  const store = new CrossPromotionPlanPlacementStore(
    {
      crossPromotionPlan: {
        findFirst: jest.fn().mockResolvedValue(row),
        update,
        updateManyAndReturn: updateHeld,
      },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue(posts) },
    } as never,
    { shape: (_: string, plan: object) => Promise.resolve(plan) } as never,
    {} as never,
  );
  const dto = {
    publicationPost: {
      title: 'New',
      publisherPublications: [publication('p1', 'new')],
    },
  } as unknown as CreateCrossPromotionPlanDto;
  return { row, store, dto, update, updateHeld };
}

describe('cross-promotion placement mapping', () => {
  it('splits held and in-flight posts for a rescheduling cleanup', async () => {
    await expect(
      setup().store.cleanupState('w', 'plan'),
    ).resolves.toMatchObject({
      remotePostIds: ['a', 'c'],
      inFlightPostIds: ['b'],
      cancelledPostIds: ['a'],
    });
  });

  it('swaps only the changed publication while the plan keeps its status', async () => {
    const { row, store, dto, update } = setup();
    const next = linked('p1', 'c1', 'n');
    await store.replacePublicationPlacements('w', 'plan', 'p1', dto, [next]);
    expect(update.mock.calls[0][0].data).toEqual({
      publicationPost: {
        title: 'Old',
        publisherPublications: [
          publication('p1', 'new'),
          publication('p2', 'old'),
        ],
      },
      placementPostIds: [linked('p2', 'c1', 'c'), next],
      status: row.status,
      lastError: null,
    });
  });

  it('takes the whole request post when a new status is given', async () => {
    const { store, dto, update } = setup();
    await store.replacePublicationPlacements(
      'w',
      'plan',
      'p1',
      dto,
      [],
      'SCHEDULED',
    );
    expect(update.mock.calls[0][0].data).toMatchObject({
      publicationPost: dto.publicationPost,
      status: 'SCHEDULED',
    });
  });

  it('replaces one channel of one publication', async () => {
    const { store, dto, updateHeld } = setup();
    const next = linked('p1', 'c2', 'n');
    await store.replacePublicationChannelPlacement(
      'w',
      'plan',
      'p1',
      'c2',
      dto,
      next,
      'SCHEDULED',
      'token',
    );
    expect(updateHeld.mock.calls[0][0].data).toEqual({
      publicationPost: {
        title: 'Old',
        publisherPublications: [
          { id: 'p1', placements: [slot('c1', 'old'), slot('c2', 'new')] },
          publication('p2', 'old'),
        ],
      },
      placementPostIds: [
        linked('p1', 'c1', 'a'),
        linked('p2', 'c1', 'c'),
        next,
      ],
      status: 'SCHEDULED',
      lastError: null,
    });
  });

  it('writes nothing for an unknown channel or publication', async () => {
    const { store, dto, updateHeld } = setup();
    const replace = (publicationId: string, channel: string) =>
      store.replacePublicationChannelPlacement(
        'w',
        'plan',
        publicationId,
        channel,
        dto,
        linked(publicationId, channel, 'n'),
        'ACTIVE',
        'token',
      );
    await expect(replace('p1', 'c9')).rejects.toThrow(BadRequestException);
    await expect(replace('p2', 'c1')).rejects.toThrow(BadRequestException);
    dto.publicationPost.publisherPublications![0].id = 'p3';
    await expect(replace('p3', 'c1')).rejects.toThrow(NotFoundException);
    expect(updateHeld).not.toHaveBeenCalled();
  });
});

import { findSlotDrafts } from './telegram-managed-slot-drafts';

const at = new Date('2026-12-22T15:00:00.000Z');
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  updatedAt: at,
  title: id,
  text: id,
  imageUrls: [] as string[],
  mediaItems: [],
  buttonRows: null,
  aiPostingRubricId: null,
  plannerFormatId: null,
  ...over,
});
const planned = (time: string, over: Record<string, unknown> = {}) => ({
  ...row(time),
  scheduledAt: new Date(`2026-12-22T${time}:00.000Z`),
  publishedAt: null,
  ...over,
});

function find(neighbours: unknown[], drafts: unknown[], replacing?: string) {
  const findMany = jest
    .fn()
    .mockResolvedValueOnce(neighbours)
    .mockResolvedValueOnce(drafts);
  const prisma = {
    telegramAiPostingSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    telegramManagedPost: { findMany },
  };
  return {
    findMany,
    result: findSlotDrafts(prisma as never, 'ws', 'city', at, replacing, at),
  };
}

describe('findSlotDrafts', () => {
  it('leaves out the rubric and format of the previous and next post only', async () => {
    const { result } = find(
      [
        planned('08:00', { aiPostingRubricId: 'far' }),
        planned('12:00', { aiPostingRubricId: 'news' }),
        planned('18:00', { plannerFormatId: 'poll' }),
      ],
      [
        row('a', { aiPostingRubricId: 'news' }),
        row('b', { plannerFormatId: 'poll' }),
        row('c', { aiPostingRubricId: 'far' }),
      ],
    );
    await expect(result).resolves.toMatchObject({
      sameTypeSkipped: 2,
      drafts: [{ id: 'c' }],
    });
  });

  it('offers a draft that looks unlike the neighbours first', async () => {
    const { result } = find(
      [planned('12:00', { imageUrls: ['one.jpg'] })],
      [
        row('photo', { imageUrls: ['two.jpg'] }),
        row('words'),
        row('empty', { text: '  ' }),
      ],
    );
    expect((await result).drafts.map(({ id }) => id)).toEqual([
      'words',
      'photo',
    ]);
  });

  it('reads only free drafts of this channel', async () => {
    const { findMany, result } = find([], []);
    await result;
    expect(
      (findMany.mock.calls as { where: unknown }[][])[1][0].where,
    ).toMatchObject({
      workspaceId: 'ws',
      telegramChannelId: 'city',
      status: 'DRAFT',
      adSalePlacements: { none: {} },
      mutualPromotionDelivery: { is: null },
    });
  });

  it('counts a failed post waiting for its retry as a neighbour, but not the replaced one', async () => {
    const { findMany, result } = find(
      [],
      [
        row('words'),
        row('button', {
          buttonRows: [
            [{ text: 'Go', url: 'https://example.com', style: 'default' }],
          ],
        }),
      ],
      'old',
    );
    await expect(result).resolves.toMatchObject({
      drafts: [{ id: 'words' }],
      sameTypeSkipped: 0,
      withButtonsSkipped: 1,
    });
    expect(
      (findMany.mock.calls as { where: unknown }[][])[0][0].where,
    ).toMatchObject({
      id: { not: 'old' },
      AND: [
        {
          OR: [
            { status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] } },
            { status: 'FAILED', deliveryNextAttemptAt: { not: null } },
          ],
        },
      ],
    });
  });
});

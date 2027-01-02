import { placeHolidayDrafts } from './telegram-ai-posting-autopilot-holidays';
import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';

it('reports a holiday draft skipped for an unresolved link and tries the next draft', async () => {
  const date = '2030-01-02';
  const draft = (id: string) => ({
    id,
    updatedAt: new Date(),
    aiPostingGeneration: {
      modelUsage: { dateWindow: { date, occasion: 'Holiday' } },
    },
  });
  const findMany = jest
    .fn()
    .mockResolvedValueOnce([draft('broken'), draft('ready')])
    .mockResolvedValue([]);
  const schedule = jest
    .fn()
    .mockRejectedValueOnce(new UnresolvedManagedPostLinksError('broken', 1))
    .mockResolvedValue({ scheduleMode: 'LOCAL' });
  const skipped = jest.fn().mockResolvedValue(true);
  const placed = jest.fn();
  await placeHolidayDrafts({
    prisma: { telegramManagedPost: { findMany } } as never,
    publication: {
      scheduleManagedPostForUser: schedule,
      replaceScheduledPost: jest.fn(),
    },
    scope: { workspaceId: 'w', telegramChannelId: 'c' },
    userId: 'u',
    viaBot: true,
    draftWhere: {},
    slots: [
      {
        state: 'AVAILABLE',
        slotId: 'slot',
        scheduledAt: `${date}T10:00:00Z`,
        timezone: 'UTC',
      } as never,
    ],
    allowed: (slots) => Promise.resolve(slots),
    before: () => Promise.resolve(true),
    placed,
    skipped,
  });
  expect(skipped).toHaveBeenCalledWith('broken');
  expect(placed).toHaveBeenCalledWith('ready', `${date}T10:00:00Z`, 'LOCAL');
});

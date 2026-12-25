import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { ScheduleRefusedError } from './telegram-managed-post-publication-slot';
import { admitNativeManagedPostSchedule } from './telegram-managed-post-schedule-admission';

const seen = new Date('2026-12-20T09:00:00.000Z');
const at = new Date('2030-01-02T18:30:00.000Z');

describe('a draft placed from its preview', () => {
  it.each([
    ['already scheduled elsewhere', { status: 'SCHEDULED', updatedAt: seen }],
    ['edited since', { status: 'DRAFT', updatedAt: new Date(+seen + 1) }],
  ])('is refused when %s, before anything is touched', async (_name, post) => {
    const update = jest.fn();
    const service = Object.assign(
      Object.create(TelegramManagedPostPublisherService.prototype) as object,
      {
        prisma: {
          telegramManagedPost: {
            findFirst: jest.fn().mockResolvedValue(post),
            update,
            updateMany: update,
          },
          telegramChannel: { findFirst: jest.fn().mockResolvedValue({}) },
        },
        sourceAccessService: { sourcesForChannel: jest.fn() },
      },
    ) as unknown as TelegramManagedPostPublisherService;
    await expect(
      service.publishManagedPost(
        'ws',
        'city',
        'p1',
        at,
        'IMAGES_THEN_TEXT',
        'u1',
        false,
        undefined,
        undefined,
        { publicationSlotId: null, reviewedUpdatedAt: seen },
      ),
    ).rejects.toBeInstanceOf(ScheduleRefusedError);
    expect(update).not.toHaveBeenCalled();
  });

  it('claims its instant even without a slot, and is refused when it is taken', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      telegramManagedPost: {
        findUnique: jest.fn().mockResolvedValue({ id: 'p1' }),
        findFirst: jest.fn().mockResolvedValue({ id: 'other', title: 'Busy' }),
      },
      telegramManagedPostScheduleAdmission: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };
    await expect(
      admitNativeManagedPostSchedule(
        tx as never,
        { id: 'p1', workspaceId: 'ws', telegramChannelId: 'city' } as never,
        at,
        { publicationSlotId: null, reviewedUpdatedAt: seen },
      ),
    ).rejects.toThrow('already used by "Busy"');
    expect(
      tx.telegramManagedPostScheduleAdmission.create,
    ).not.toHaveBeenCalled();
  });
});

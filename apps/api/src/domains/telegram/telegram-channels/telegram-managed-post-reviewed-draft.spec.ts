import { Prisma } from '@prisma/client';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { ScheduleRefusedError } from './telegram-managed-post-publication-slot';
import {
  admitNativeManagedPostSchedule,
  managedPostScheduleAdmissionHttpError,
  persistLocalManagedPostSchedule,
} from './telegram-managed-post-schedule-admission';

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

  it('refuses, not fails, a draft edited before the admission', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      telegramManagedPost: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ id: 'p1' })
          .mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPostScheduleAdmission: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };
    const error: unknown = await admitNativeManagedPostSchedule(
      tx as never,
      {
        id: 'p1',
        workspaceId: 'ws',
        telegramChannelId: 'city',
        text: 'Seen',
        imageUrls: [],
        status: 'DRAFT',
        updatedAt: seen,
      } as never,
      at,
      { publicationSlotId: null, reviewedUpdatedAt: seen },
    ).catch((caught: unknown) => caught);
    expect(managedPostScheduleAdmissionHttpError(error)).toBeInstanceOf(
      ScheduleRefusedError,
    );
  });

  it('writes a local schedule only over the version that was read', async () => {
    const update = jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('gone', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      telegramManagedPost: {
        findUnique: jest.fn().mockResolvedValue({ id: 'p1' }),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update,
      },
      telegramManagedPostScheduleAdmission: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      telegramManagedPostSendOperation: { deleteMany: jest.fn() },
    };
    await expect(
      persistLocalManagedPostSchedule(
        {
          $transaction: (run: (db: unknown) => Promise<unknown>) => run(tx),
        } as never,
        {
          id: 'p1',
          workspaceId: 'ws',
          telegramChannelId: 'city',
          text: 'Seen',
          imageUrls: [],
          status: 'DRAFT',
          updatedAt: seen,
        } as never,
        at,
        { sourceId: 'bot', sourceType: 'BOT' },
        undefined,
        undefined,
        undefined,
        { publicationSlotId: null, reviewedUpdatedAt: seen },
      ),
    ).rejects.toBeInstanceOf(ScheduleRefusedError);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'p1', status: 'DRAFT', updatedAt: seen },
      }),
    );
  });
});

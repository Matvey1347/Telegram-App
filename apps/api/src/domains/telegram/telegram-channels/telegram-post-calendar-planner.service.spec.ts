import { NotFoundException } from '@nestjs/common';
import { TelegramManagedPostStatus } from '@prisma/client';
import { TelegramPostCalendarPlannerService } from './telegram-post-calendar-planner.service';

describe('TelegramPostCalendarPlannerService', () => {
  const setup = (bookings: object[] = []) => {
    const prisma = {
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'channel-1',
          workspaceId: 'workspace-1',
        }),
      },
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ timezone: 'Europe/Warsaw' }),
      },
      postGroup: {
        count: jest.fn().mockResolvedValue(1),
      },
      telegramPostPlannerFormat: {
        count: jest
          .fn()
          .mockImplementation(async (args) => args?.where?.id?.in?.length ?? 1),
        findFirst: jest.fn().mockResolvedValue({ id: 'format-1' }),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
      },
      telegramChannelPublicationScheduleAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramPostPlannerSlot: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'slot-1',
            workspaceId: 'workspace-1',
            telegramChannelId: 'channel-1',
            formatId: 'format-1',
            postGroupIds: ['group-1'],
            weekday: 1,
            time: '09:30',
            timezone: 'Europe/Warsaw',
            position: 0,
            isActive: true,
            createdAt: new Date('2026-08-01T00:00:00.000Z'),
            updatedAt: new Date('2026-08-01T00:00:00.000Z'),
          },
          {
            id: 'slot-2',
            workspaceId: 'workspace-1',
            telegramChannelId: 'channel-1',
            formatId: 'format-1',
            postGroupIds: ['group-1'],
            weekday: 1,
            time: '11:00',
            timezone: 'Europe/Warsaw',
            position: 1,
            isActive: true,
            createdAt: new Date('2026-08-01T00:00:00.000Z'),
            updatedAt: new Date('2026-08-01T00:00:00.000Z'),
          },
        ]),
        create: jest.fn(),
        update: jest.fn(),
        findFirst: jest.fn(),
      },
      telegramAiPostingSettings: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramManagedPost: {
        findMany: jest.fn().mockImplementation((args: {
          select?: { scheduledAt?: boolean };
          where?: { status?: unknown; plannerRunId?: unknown; id?: { notIn?: string[] } };
        }) => {
          if (bookings.length && args?.where?.status !== 'DRAFT') return bookings;
          if (args?.where?.plannerRunId) return [{
            id: 'existing', revisions: [], scheduledAt: new Date('2099-08-10T07:30:00Z'),
            plannerSlot: { time: '09:30', timezone: 'Europe/Warsaw' },
          }];
          if (args?.select?.scheduledAt) return [];
          const posts = [
            {
              id: 'post-1',
              title: 'First',
              groupId: 'group-1',
              groupPosition: 0,
              createdAt: new Date('2026-08-01T00:00:00.000Z'),
            },
            {
              id: 'post-2',
              title: 'Second',
              groupId: 'group-1',
              groupPosition: 1,
              createdAt: new Date('2026-08-02T00:00:00.000Z'),
            },
          ];
          const excluded = new Set(args?.where?.id?.notIn ?? []);
          return posts.filter((post) => !excluded.has(post.id));
        }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: jest
        .fn()
        .mockImplementation(async (callback) => callback(prisma)),
    };
    const workspaceService = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const telegramChannelsService = {
      returnManagedPostToDraft: jest.fn().mockResolvedValue({}),
      scheduleManagedPostsBatch: jest.fn().mockResolvedValue({
        action: 'SCHEDULE_SEQUENCE',
        total: 2,
        successCount: 2,
        failedCount: 0,
        skippedCount: 0,
        results: [
          {
            postId: 'post-1',
            title: 'First',
            success: true,
            action: 'SCHEDULED',
            newStatus: TelegramManagedPostStatus.SCHEDULED,
          },
          {
            postId: 'post-2',
            title: 'Second',
            success: true,
            action: 'SCHEDULED',
            newStatus: TelegramManagedPostStatus.SCHEDULED,
          },
        ],
      }),
    };
    const service = new TelegramPostCalendarPlannerService(
      prisma as never,
      workspaceService as never,
      telegramChannelsService as never,
      telegramChannelsService as never,
    );
    return { prisma, service, telegramChannelsService };
  };

  it('builds deterministic assignments from active slots and draft posts', async () => {
    const { service } = setup();

    const dto = {
      from: '2099-08-10',
      to: '2099-08-10',
      postGroupIds: ['group-1'],
      formatIds: ['format-1'],
    };
    const result = await service.preview('user-1', 'channel-1', dto);
    const repeated = await service.preview('user-1', 'channel-1', dto);

    expect(result.assignments.map((assignment) => assignment.postId)).toEqual(
      repeated.assignments.map((assignment) => assignment.postId),
    );
    expect(result.assignments.map((assignment) => assignment.slotId)).toEqual([
      'slot-1',
      'slot-2',
    ]);
    expect(result.summary).toMatchObject({
      eligiblePosts: 2,
      availableSlots: 2,
      plannedPosts: 2,
      unfilledSlots: 0,
    });
  });

  it('leaves a moved post in place and never gives its old time to a new draft', async () => {
    const moved = {
      id: 'moved', scheduledAt: new Date('2099-08-10T08:30:00Z'),
      revisions: [{ scheduledAt: new Date('2099-08-10T07:30:00Z') }],
      plannerSlot: { time: '09:30', timezone: 'Europe/Warsaw' },
    };
    const { service, telegramChannelsService } = setup([moved]);
    const result = await service.rerollDay('user-1', 'channel-1', { date: '2099-08-10' });
    expect(telegramChannelsService.returnManagedPostToDraft).not.toHaveBeenCalled();
    expect(result.preview.assignments.map((item) => item.slotId)).toEqual(['slot-2']);
  });

  it('respects a full local day even when none of the posts match a planner slot', async () => {
    const { service } = setup([
      { scheduledAt: new Date('2099-08-09T22:15:00Z'), revisions: [] },
      { scheduledAt: new Date('2099-08-10T08:30:00Z'), revisions: [] },
    ]);
    const result = await service.preview('user-1', 'channel-1', { from: '2099-08-10', to: '2099-08-10' });
    expect(result.summary.availableSlots).toBe(0);
    expect(result.assignments).toEqual([]);
  });

  it('uses each publishing time only once when formats share the same slot', async () => {
    const { prisma, service } = setup();
    const existingSlots = await prisma.telegramPostPlannerSlot.findMany();
    prisma.telegramPostPlannerSlot.findMany.mockResolvedValue([
      ...existingSlots,
      {
        ...existingSlots[0],
        id: 'slot-duplicate',
        formatId: 'format-2',
        position: 2,
      },
    ]);

    const result = await service.preview('user-1', 'channel-1', {
      from: '2099-08-10',
      to: '2099-08-10',
      formatWeights: { 'format-1': 50, 'format-2': 50 },
    });

    expect(result.summary.availableSlots).toBe(2);
    expect(
      new Set(result.assignments.map((assignment) => assignment.scheduledAt))
        .size,
    ).toBe(result.assignments.length);
  });

  it('excludes posts already used by other days when rerolling a preview', async () => {
    const { service } = setup();

    const result = await service.preview('user-1', 'channel-1', {
      from: '2099-08-10',
      to: '2099-08-10',
      formatIds: ['format-1'],
      excludePostIds: ['post-1'],
    });

    expect(result.assignments.map((assignment) => assignment.postId)).toEqual([
      'post-2',
    ]);
  });

  it('rerolls a day by rotating eligible posts without changing slots', async () => {
    const { service } = setup();

    const baseline = await service.preview('user-1', 'channel-1', {
      from: '2099-08-10',
      to: '2099-08-10',
      postGroupIds: ['group-1'],
      formatIds: ['format-1'],
    });
    const result = await service.preview('user-1', 'channel-1', {
      from: '2099-08-10',
      to: '2099-08-10',
      postGroupIds: ['group-1'],
      formatIds: ['format-1'],
      rerollOffset: 1,
    });

    expect(
      result.assignments.map((assignment) => assignment.postId),
    ).not.toEqual(baseline.assignments.map((assignment) => assignment.postId));
    expect(result.assignments.map((assignment) => assignment.slotId)).toEqual([
      'slot-1',
      'slot-2',
    ]);
  });

  it('excludes planner formats with zero frequency from preview assignments', async () => {
    const { prisma, service } = setup();
    const plannerSlots = [
      {
        id: 'slot-1',
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
        formatId: 'format-1',
        postGroupIds: ['group-1'],
        weekday: 1,
        time: '09:30',
        timezone: 'Europe/Warsaw',
        position: 0,
        isActive: true,
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        updatedAt: new Date('2026-08-01T00:00:00.000Z'),
      },
      {
        id: 'slot-2',
        workspaceId: 'workspace-1',
        telegramChannelId: 'channel-1',
        formatId: 'format-2',
        postGroupIds: ['group-1'],
        weekday: 1,
        time: '11:00',
        timezone: 'Europe/Warsaw',
        position: 1,
        isActive: true,
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        updatedAt: new Date('2026-08-01T00:00:00.000Z'),
      },
    ];
    prisma.telegramPostPlannerSlot.findMany.mockImplementation(async (args) => {
      const formatIds = args?.where?.formatId?.in as string[] | undefined;
      return formatIds
        ? plannerSlots.filter((slot) => formatIds.includes(slot.formatId))
        : plannerSlots;
    });

    const result = await service.preview('user-1', 'channel-1', {
      from: '2099-08-10',
      to: '2099-08-10',
      postGroupIds: ['group-1'],
      formatWeights: {
        'format-1': 100,
        'format-2': 0,
      },
    });

    expect(result.assignments.map((assignment) => assignment.slotId)).toEqual([
      'slot-1',
    ]);
    expect(result.assignments.map((assignment) => assignment.formatId)).toEqual(
      ['format-1'],
    );
  });

  it('reroll day returns existing auto-planned posts to draft before applying', async () => {
    const { service, telegramChannelsService } = setup();

    const result = await service.rerollDay('user-1', 'channel-1', {
      date: '2099-08-10',
      postGroupIds: ['group-1'],
      formatIds: ['format-1'],
    });

    expect(telegramChannelsService.returnManagedPostToDraft).toHaveBeenCalled();
    expect(result.plannerRunId).toEqual(expect.any(String));
    expect(result.preview.assignments.length).toBeGreaterThan(0);
  });

  it('rejects planner slots for post groups outside the workspace channel', async () => {
    const { prisma, service } = setup();
    prisma.postGroup.count.mockResolvedValue(0);

    await expect(
      service.createSlot('user-1', 'channel-1', {
        weekday: 1,
        time: '09:30',
        postGroupIds: ['foreign-group'],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('applies through managed-post batch scheduling and stores provenance', async () => {
    const { prisma, service, telegramChannelsService } = setup();

    const result = await service.apply('user-1', 'channel-1', {
      from: '2099-08-10',
      to: '2099-08-10',
      postGroupIds: ['group-1'],
      formatIds: ['format-1'],
    });

    expect(
      telegramChannelsService.scheduleManagedPostsBatch,
    ).toHaveBeenCalledWith('user-1', 'channel-1', {
      items: [
        ...result.preview.assignments.map((assignment) => ({
          postId: assignment.postId,
          scheduledAt: assignment.scheduledAt,
        })),
      ],
    });
    const firstAssignment = result.preview.assignments[0];
    expect(prisma.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: firstAssignment.postId,
          workspaceId: 'workspace-1',
          telegramChannelId: 'channel-1',
        },
        data: expect.objectContaining({
          plannerFormatId: firstAssignment.formatId,
          plannerSlotId: firstAssignment.slotId,
          plannerRunId: result.plannerRunId,
          plannerProvenance: expect.objectContaining({
            planner: 'telegram_posts_auto_calendar',
            plannerRunId: result.plannerRunId,
          }),
        }),
      }),
    );
  });
});

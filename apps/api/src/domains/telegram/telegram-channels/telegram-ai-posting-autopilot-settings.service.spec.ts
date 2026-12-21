import type { AutopilotBatchBudgetPolicy } from '../../operations/ai/ai-autopilot-batch-budget';
import { Prisma } from '@prisma/client';
import { TelegramAiPostingAutopilotSettingsService } from './telegram-ai-posting-autopilot-settings.service';

const allocation = { batchId: '01234567-89ab-4def-8123-456789abcdef', spendLimitCents: 200 };

describe('AI Posting Autopilot activation', () => {
  function setup(postingCappedBatchEnabled = true, approval: AutopilotBatchBudgetPolicy | 'DENIED' | 'DAILY_MEDIA_BLOCKED' = 'STANDARD') {
    const settings = {
      configuration: { topic: 'Editorial idea', audience: 'Readers' },
      configurationVersion: 2,
      autopilotEnabled: false,
      draftExpirationDays: 30,
    };
    const prisma = {
      $executeRaw: jest.fn(),
      $transaction: async (run: (tx: object) => unknown) => run(prisma),
      aiBudgetPeriod: {
        upsert: jest.fn().mockResolvedValue({ id: 'group', spent: new Prisma.Decimal(0), periodEnd: new Date(8640000000000000) }),
        create: jest.fn(), update: jest.fn(),
      },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ id: 'channel', title: 'Жіноча сила🍃' }),
      },
      telegramAiPostingSettings: {
        findFirst: jest.fn().mockResolvedValue(settings),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramChannelPublicationScheduleAssignment: {
        findFirst: jest.fn().mockResolvedValue({
          selectionMode: 'FULL',
          selectedSlots: [],
          schedule: {
            slots: ['08:00', '12:00', '16:00', '20:00'].map((time) => ({
              id: time,
              time,
              isOptional: time === '12:00',
            })),
          },
        }),
      },
      telegramAiPostingAutopilotRun: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(), create: jest.fn(),
      },
      telegramManagedPost: {
        count: jest.fn().mockResolvedValueOnce(117).mockResolvedValue(112),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      aiWorkspaceConfig: {
        findUnique: jest.fn().mockResolvedValue({
          enabled: true,
          automaticEnabled: true,
          aiPostingUnlimited: true,
        }),
      },
      aiCategoryConfig: {
        findMany: jest.fn().mockResolvedValue([{}, {}, {}, {}]),
      },
    };
    const auth = {
      require: jest.fn().mockResolvedValue({ workspaceId: 'workspace' }),
    };
    return {
      prisma,
      auth,
      service: new TelegramAiPostingAutopilotSettingsService(
        prisma as never,
        auth as never,
        { postingCappedBatchEnabled, cappedBatchApproval: () => approval } as never,
      ),
    };
  }

  it('activates only the selected workspace channel and derives a 150-draft cap from its plan', async () => {
    const { service, prisma, auth } = setup();
    await expect(
      service.update('user', 'channel', {
        enabled: true,
      }),
    ).resolves.toMatchObject({
      weeklySlotsMin: 21,
      weeklySlotsMax: 28,
      drafts: 117,
      draftsToGenerate: 38,
      targetReadyDrafts: 150,
      readyDrafts: 112,
    });
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace',
        telegramChannelId: 'channel',
        autopilotEnabled: false,
        configurationVersion: 2,
      },
      data: expect.objectContaining({
        mode: 'AUTOPILOT',
        autopilotEnabled: true,
        draftExpirationDays: 60,
      }),
    });
    expect(auth.require.mock.calls).toEqual([
      ['user', 'posts.manage'],
      ['user', 'operations.executeAi'],
    ]);
  });

  it.each([
    { stored: 225, target: 225, draftsToGenerate: 113 },
    { stored: 251, target: 150, draftsToGenerate: 38 },
  ])(
    'shows a bounded stock target of $target when $stored is stored',
    async ({ stored, target, draftsToGenerate }) => {
      const { service, prisma } = setup();
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
        configuration: { autopilotStockTarget: stored },
      });
      await expect(service.read('user', 'channel')).resolves.toMatchObject({
        targetReadyDrafts: target,
        draftsToGenerate,
      });
    },
  );

  it('enables scheduling when automatic AI generation is unavailable', async () => {
    const { service, prisma } = setup();
    prisma.aiCategoryConfig.findMany.mockResolvedValue([{}]);
    await expect(
      service.update('user', 'channel', {
        enabled: true,
      }),
    ).resolves.toMatchObject({ automaticGenerationAvailable: false });
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenCalledTimes(
      1,
    );
  });

  it('keeps count-only requests on the existing queue without creating an allocation', async () => {
    const { service, prisma } = setup();
    await expect(service.requestBatch('user', 'channel', { count: 10 }))
      .resolves.toEqual({ queued: true, count: 10 });
    expect(prisma.aiBudgetPeriod.upsert).not.toHaveBeenCalled();
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ autopilotLastSummary: { batchRequest: { count: 10 } } }),
    }));
  });

  it('rejects partial budget options without queueing a legacy batch', async () => {
    const { service, prisma } = setup();
    await expect(service.requestBatch('user', 'channel', { count: 10, batchId: allocation.batchId }))
      .rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_BUDGET_REQUIRED');
    expect(prisma.telegramAiPostingSettings.updateMany).not.toHaveBeenCalled();
  });

  it('keeps new capped batches disabled during rollout', async () => {
    const { service, prisma } = setup(false);
    await expect(service.requestBatch('user', 'channel', { ...allocation, count: 40 }))
      .rejects.toThrow('AI_POSTING_CAPPED_BATCH_DISABLED');
    expect(prisma.aiBudgetPeriod.upsert).not.toHaveBeenCalled();
  });

  it('queues an owner batch of forty drafts for the next run without touching the stock cap', async () => {
    const { service, prisma, auth } = setup();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', updatedAt: new Date('2026-12-20T20:00:00Z'), autopilotLastSummary: { topUpPending: false },
      autopilotNextRunAt: new Date('2026-12-22T00:00:00Z'),
    });
    await expect(service.requestBatch('user', 'channel', { ...allocation, count: 40 })).resolves.toMatchObject({ queued: true, count: 40, runId: expect.stringMatching(/^manual-batch-/) });
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'settings',
        updatedAt: new Date('2026-12-20T20:00:00Z'),
        OR: [{ autopilotLeaseExpiresAt: null }, { autopilotLeaseExpiresAt: { lte: expect.any(Date) } }],
      }),
      data: {
        autopilotLastSummary: { topUpPending: false, cappedBatchRequest: { count: 40, runId: expect.any(String), batchId: allocation.batchId, budgetPolicy: 'STANDARD', spendLimitCents: 200, consolidateReport: false, resumeAt: '2026-12-22T00:00:00.000Z' } },
        autopilotNextRunAt: null,
        autopilotCappedNextRunAt: expect.any(Date),
        autopilotLeaseExpiresAt: null,
      },
    }));
    expect(auth.require.mock.calls).toEqual([['user', 'posts.manage'], ['user', 'operations.executeAi']]);
  });

  it('persists 180 drafts and the elevated policy only for an approved nine-dollar allocation', async () => {
    const { service, prisma } = setup(true, 'APPROVED_18_USD');
    const request = { ...allocation, count: 180, spendLimitCents: 900 };
    await expect(service.requestBatch('user', 'channel', request)).resolves.toMatchObject({ queued: true, count: 180 });
    expect(prisma.telegramAiPostingAutopilotRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ summary: expect.objectContaining({
        count: 180, spendLimitCents: 900, budgetPolicy: 'APPROVED_18_USD',
      }) }),
    });
    await expect(setup().service.requestBatch('user', 'channel', request))
      .rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_BUDGET_REQUIRED');
    await expect(setup(true, 'DENIED').service.requestBatch('user', 'channel', request))
      .rejects.toThrow('AI_POSTING_BATCH_APPROVAL_REQUIRED');
    await expect(service.requestBatch('user', 'channel', { ...request, count: 251 }))
      .rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_INVALID');
    await expect(setup(true, 'APPROVED_18_USD').service.requestBatch('user', 'channel', { ...request, count: 250 }))
      .resolves.toMatchObject({ queued: true, count: 250 });
  });

  it('refuses Daily and misbound channels before allocating any approved money', async () => {
    const daily = setup(true, 'DAILY_MEDIA_BLOCKED');
    const dto = { ...allocation, count: 180, spendLimitCents: 900 };
    await expect(daily.service.requestBatch('user', 'channel', dto))
      .rejects.toThrow('AI_POSTING_BATCH_POSTCARD_UNSUPPORTED');
    expect(daily.prisma.aiBudgetPeriod.upsert).not.toHaveBeenCalled();
    const wrong = setup(true, 'APPROVED_18_USD');
    wrong.prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel', title: 'Other' });
    await expect(wrong.service.requestBatch('user', 'channel', dto))
      .rejects.toThrow('AI_POSTING_BATCH_APPROVAL_REQUIRED');
    expect(wrong.prisma.aiBudgetPeriod.upsert).not.toHaveBeenCalled();
    await expect(setup(true, 'APPROVED_18_USD').service.requestBatch('user', 'channel', { ...dto, spendLimitCents: 899 }))
      .rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_BUDGET_REQUIRED');
  });

  it('rejects a channel allocation that would exceed the shared eight dollars', async () => {
    const { service, prisma } = setup();
    prisma.aiBudgetPeriod.upsert.mockResolvedValue({
      id: 'group', spent: new Prisma.Decimal('6.01'), periodEnd: new Date(Date.now() + 100000),
    });
    await expect(service.requestBatch('user', 'channel', { ...allocation, count: 10 }))
      .rejects.toThrow('AI_BUDGET_EXHAUSTED');
    expect(prisma.telegramAiPostingAutopilotRun.create).not.toHaveBeenCalled();
  });

  it('rejects a retry of the same channel and group before allocating again', async () => {
    const { service, prisma } = setup();
    prisma.telegramAiPostingAutopilotRun.findUnique.mockResolvedValue({ id: 'existing' });
    await expect(service.requestBatch('user', 'channel', { ...allocation, count: 10 }))
      .rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_ALREADY_REQUESTED');
    expect(prisma.aiBudgetPeriod.upsert).not.toHaveBeenCalled();
  });

  it('rejects invalid quantities, disabled autopilot and an overlapping run', async () => {
    const { service, prisma } = setup();
    await expect(service.requestBatch('user', 'channel', { count: 11 }))
      .rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_INVALID');
    for (const count of [0, 151, 2.5])
      await expect(service.requestBatch('user', 'channel', { ...allocation, count })).rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_INVALID');
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(null);
    await expect(service.requestBatch('user', 'channel', { ...allocation, count: 10 })).rejects.toThrow('AI_POSTING_AUTOPILOT_DISABLED');
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ id: 'settings', updatedAt: new Date(), autopilotLastSummary: { batchRequest: { count: 3 } } });
    await expect(service.requestBatch('user', 'channel', { ...allocation, count: 10 })).rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_PENDING');
    // A competing request or a finished run changed updatedAt between the read and the conditional write.
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ id: 'settings', updatedAt: new Date(), autopilotLastSummary: null });
    prisma.telegramAiPostingSettings.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.requestBatch('user', 'channel', { ...allocation, count: 10 })).rejects.toThrow('AI_POSTING_AUTOPILOT_RUN_IN_PROGRESS');
  });

  it('allows pausing and leaves generated drafts and reserved slots alone', async () => {
    const { service, prisma, auth } = setup();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      autopilotEnabled: true,
    });
    await service.update('user', 'channel', { enabled: false });
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace',
        telegramChannelId: 'channel',
        autopilotEnabled: true,
      },
      data: { autopilotEnabled: false, autopilotNextRunAt: null },
    });
    expect(auth.require.mock.calls).toEqual([['user', 'posts.manage']]);
  });

  it('returns bounded channel history and the current stage of a leased run', async () => {
    const { service, prisma } = setup();
    const startedAt = new Date(Date.now() - 1000);
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      autopilotEnabled: true,
      autopilotLeaseExpiresAt: new Date(Date.now() + 60_000),
    });
    prisma.telegramAiPostingAutopilotRun.findMany.mockResolvedValue([
      {
        id: 'active',
        status: 'RUNNING',
        currentStage: 'GENERATE_DRAFTS',
        startedAt,
        stages: [{ id: 'stage', stage: 'GENERATE_DRAFTS', startedAt, metadata: { requested: 4 } }],
      },
      {
        id: 'past', status: 'PARTIAL', startedAt, completedAt: startedAt,
        failureType: 'AI_API_UNAVAILABLE', stages: [],
        summary: { generated: 2, scheduled: 1, costs: { text: '0.05' }, errors: ['AI_API_UNAVAILABLE', 'private provider error'] },
      },
    ]);

    await expect(service.read('user', 'channel')).resolves.toMatchObject({
      activeRunId: 'active',
      activeStage: 'GENERATE_DRAFTS',
      history: [
        { id: 'active', stages: [{ startedAt: startedAt.toISOString(), targetCount: 4 }] },
        { id: 'past', errorCodes: ['AI_API_UNAVAILABLE'], summary: { generated: 2, scheduled: 1, costs: { text: '0.05' } } },
      ],
    });
    expect(prisma.telegramAiPostingAutopilotRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'workspace', telegramChannelId: 'channel' },
        take: 10,
      }),
    );

    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      autopilotEnabled: true, autopilotLeaseExpiresAt: startedAt,
    });
    await expect(service.read('user', 'channel')).resolves.toMatchObject({
      activeRunId: null, activeStage: null,
      history: expect.arrayContaining([expect.objectContaining({ id: 'active' })]),
    });
  });

  it('does not read history for a channel outside the workspace', async () => {
    const { service, prisma } = setup();
    prisma.telegramChannel.findFirst.mockResolvedValue(null);
    await expect(service.read('user', 'other-channel')).rejects.toThrow('Telegram channel not found');
    expect(prisma.telegramAiPostingAutopilotRun.findMany).not.toHaveBeenCalled();
  });
});

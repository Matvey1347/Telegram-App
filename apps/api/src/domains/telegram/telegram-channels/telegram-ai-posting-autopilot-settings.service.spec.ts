import { TelegramAiPostingAutopilotSettingsService } from './telegram-ai-posting-autopilot-settings.service';

describe('AI Posting Autopilot activation', () => {
  function setup() {
    const settings = {
      configuration: { topic: 'Editorial idea', audience: 'Readers' },
      configurationVersion: 2,
      autopilotEnabled: false,
      draftExpirationDays: 30,
    };
    const prisma = {
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ id: 'channel' }),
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

  it('returns the same draft target and settings regardless of the legacy maxReadyDrafts', async () => {
    const first = setup();
    const second = setup();
    const stored = {
      configuration: {
        topic: 'Editorial idea',
        audience: 'Readers',
        autopilotStockTarget: 225,
      },
      configurationVersion: 2,
      autopilotEnabled: false,
      draftExpirationDays: 30,
      maxReadyDrafts: 1,
    };
    first.prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(stored);
    const storedWithHigherLimit = { ...stored, maxReadyDrafts: 999 };
    second.prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(
      storedWithHigherLimit,
    );

    const state = await first.service.read('user', 'channel');
    expect(state).toMatchObject({
      targetReadyDrafts: 225,
      draftsToGenerate: 113,
    });
    expect(await second.service.read('user', 'channel')).toEqual(state);
  });

  it('reports the stock-only channel state and rejects the legacy uncapped batch', async () => {
    const { service, prisma } = setup();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      configuration: { autopilotStockOnly: true, autopilotStockTarget: 250 },
      autopilotEnabled: true,
    });

    await expect(service.read('user', 'channel')).resolves.toMatchObject({
      enabled: true, stockOnly: true, automaticGenerationAvailable: false,
      targetReadyDrafts: 250, draftsToGenerate: 0,
    });
    expect(prisma.aiWorkspaceConfig.findUnique).not.toHaveBeenCalled();
    await expect(service.requestBatch('user', 'channel', { count: 10 }))
      .rejects.toThrow('AI_POSTING_AUTOPILOT_STOCK_ONLY');
    expect(prisma.telegramAiPostingSettings.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    { stored: 225, target: 225, draftsToGenerate: 113 },
    { stored: 701, target: 150, draftsToGenerate: 38 },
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

  it('counts only drafts made since the channel cut-off as ready stock', async () => {
    const { service, prisma } = setup();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      configuration: { autopilotDraftsSince: '2026-12-23T00:00:00.000Z' },
    });
    await service.read('user', 'channel');
    expect(prisma.telegramManagedPost.count).toHaveBeenLastCalledWith({
      where: expect.objectContaining({
        AND: expect.arrayContaining([
          { createdAt: { gte: new Date('2026-12-23T00:00:00.000Z') } },
        ]),
      }),
    });
  });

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

  it('queues an owner batch of ten drafts for the next run without touching the stock cap', async () => {
    const { service, prisma, auth } = setup();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', updatedAt: new Date('2026-12-20T20:00:00Z'), autopilotLastSummary: { topUpPending: false },
    });
    await expect(service.requestBatch('user', 'channel', { count: 10 })).resolves.toEqual({ queued: true, count: 10 });
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'settings',
        updatedAt: new Date('2026-12-20T20:00:00Z'),
        OR: [{ autopilotLeaseExpiresAt: null }, { autopilotLeaseExpiresAt: { lte: expect.any(Date) } }],
      }),
      data: {
        autopilotLastSummary: { topUpPending: false, batchRequest: { count: 10 } },
        autopilotNextRunAt: expect.any(Date),
      },
    }));
    expect(auth.require.mock.calls).toEqual([['user', 'posts.manage'], ['user', 'operations.executeAi']]);
  });

  it('rejects a batch outside 1..10, a disabled autopilot and a run in progress', async () => {
    const { service, prisma } = setup();
    for (const count of [0, 11, 2.5])
      await expect(service.requestBatch('user', 'channel', { count })).rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_INVALID');
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(null);
    await expect(service.requestBatch('user', 'channel', { count: 10 })).rejects.toThrow('AI_POSTING_AUTOPILOT_DISABLED');
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ id: 'settings', updatedAt: new Date(), autopilotLastSummary: { batchRequest: { count: 3 } } });
    await expect(service.requestBatch('user', 'channel', { count: 10 })).rejects.toThrow('AI_POSTING_AUTOPILOT_BATCH_PENDING');
    // A competing request or a finished run changed updatedAt between the read and the conditional write.
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ id: 'settings', updatedAt: new Date(), autopilotLastSummary: null });
    prisma.telegramAiPostingSettings.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.requestBatch('user', 'channel', { count: 10 })).rejects.toThrow('AI_POSTING_AUTOPILOT_RUN_IN_PROGRESS');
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

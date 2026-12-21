import { BadGatewayException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';

describe('AI Posting Autopilot channel execution', () => {
  const scope = { workspaceId: 'workspace', telegramChannelId: 'channel' };
  const future = (days: number, minute = 0) =>
    new Date(Date.now() + days * 86_400_000 + minute * 60_000).toISOString();
  const slot = (
    days: number,
    kind = 'CONTENT',
    state = 'AVAILABLE',
    minute = 0,
  ) => ({
    kind,
    state,
    slotId: `plan-${kind}`,
    scheduledAt: future(days, minute),
  });

  const make = () => {
    const prisma = {
      telegramAiPostingSettings: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'settings',
          mode: 'AUTOPILOT',
          aiMonthlyBudget: new Prisma.Decimal(20),
          draftExpirationDays: 60,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'owner' }),
      },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ title: 'Editorial' }),
      },
      telegramChannelPublicationScheduleAssignment: {
        findFirst: jest.fn().mockResolvedValue({
          selectionMode: 'SUBSET',
          selectedSlots: [{ slotId: 'evening' }],
          schedule: {
            slots: [
              { id: 'evening', time: '18:00' },
              { id: 'morning', time: '08:00' },
            ],
          },
        }),
      },
      aiWorkspaceConfig: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            enabled: true,
            automaticEnabled: true,
            aiPostingUnlimited: true,
          }),
      },
      aiCategoryConfig: {
        findMany: jest.fn().mockResolvedValue([{}, {}, {}, {}]),
      },
      telegramManagedPost: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramAiPostingAutopilotRun: { update: jest.fn() },
      telegramAiPostingAutopilotStage: { create: jest.fn() },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { stage: 'search', bucket: 'successful', cost: new Prisma.Decimal('0.008'), unknown: 0 },
          { stage: 'search', bucket: 'failed', cost: new Prisma.Decimal('0.004'), unknown: 1 },
        ]),
    };
    const generator = {
      generate: jest.fn().mockResolvedValue({ generated: [], failures: [], runId: 'empty', version: 1 }).mockResolvedValueOnce({
        generated: [
          { imageUrl: 'stored-image', mediaReadiness: 'READY' },
          { imageUrl: null, mediaReadiness: 'MISSING' },
        ],
        failures: [{ code: 'AI_POSTING_IMAGE_PROVIDER_FAILED' }],
        runId: 'test-run',
        version: 1,
      }),
    };
    const testRuns = {
      reviewPublication: jest
        .fn()
        .mockResolvedValueOnce({ version: 2 })
        .mockResolvedValueOnce({
          version: 3,
          publications: [{ savedPostId: 'new' }],
        }),
    };
    const calendar = {
      occurrencesByChannels: jest.fn().mockResolvedValue({
        channel: [
          slot(1, 'AD'),
          slot(1, 'CONTENT', 'OCCUPIED', 1),
          slot(2),
          slot(12),
        ],
      }),
    };
    const publication = {
      scheduleManagedPost: jest
        .fn()
        .mockResolvedValue({ scheduleMode: 'LOCAL' }),
    };
    const auth = { require: jest.fn() };
    const service = new TelegramAiPostingAutopilotChannelService(
      prisma as never,
      generator as never,
      testRuns as never,
      calendar as never,
      publication as never,
      auth as never,
    );
    return {
      service,
      prisma,
      generator,
      testRuns,
      publication,
      calendar,
      auth,
    };
  };

  it.each([true, false, 'true', undefined])(
    'uses Bot API scheduling only for a boolean opt-in (%p)',
    async (autopilotScheduleViaBot) => {
      const { service, prisma, publication, calendar } = make();
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce({
        id: 'settings',
        mode: 'AUTOPILOT',
        draftExpirationDays: 60,
        configuration: { autopilotScheduleViaBot },
      });
      prisma.telegramManagedPost.count.mockResolvedValue(100);
      prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'draft' }]);
      const occurrence = slot(2);
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [occurrence] });

      await service.run(scope.workspaceId, scope.telegramChannelId, 'run', 'worker');

      expect(publication.scheduleManagedPost.mock.calls).toEqual([[
        'owner', 'channel', 'draft',
        {
          scheduledAt: occurrence.scheduledAt,
          publicationSlotId: occurrence.slotId,
          longTextMode: 'CAPTION_THEN_TEXT',
        },
        undefined,
        autopilotScheduleViaBot === true,
      ]]);
    },
  );

  it('reuses verified drafts before generating and schedules only empty content slots from the assigned plan', async () => {
    const { service, prisma, generator, testRuns, publication } = make();
    prisma.telegramManagedPost.findMany
      .mockResolvedValueOnce([{ id: 'existing' }])
      .mockResolvedValueOnce([{ id: 'new' }]);
    const run = await service.run(
      scope.workspaceId,
      scope.telegramChannelId,
      'run',
      'worker',
    );

    expect(
      publication.scheduleManagedPost.mock.calls.map(([, , id, dto]) => [
        id,
        dto.publicationSlotId,
      ]),
    ).toEqual([
      ['existing', 'plan-CONTENT'],
      ['new', 'plan-CONTENT'],
    ]);
    expect(
      publication.scheduleManagedPost.mock.invocationCallOrder[0],
    ).toBeLessThan(generator.generate.mock.invocationCallOrder[0]);
    expect(generator.generate).toHaveBeenCalledWith(
      'owner',
      'channel',
      10,
      'AUTOMATIC',
      'run',
    );
    expect(
      testRuns.reviewPublication.mock.calls.map(([, , , index, , action]) => [
        index,
        action,
      ]),
    ).toEqual([
      [0, 'approve'],
      [0, 'save'],
    ]);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ...scope,
          AND: expect.arrayContaining([
            {
              OR: [
                { aiPostingReviewStatus: null },
                { aiPostingReviewStatus: 'APPROVED' },
              ],
            },
          ]),
          imageUrls: { isEmpty: false },
        }),
      }),
    );
    expect(run).toMatchObject({
      status: 'PARTIAL',
      generated: 1,
      scheduled: 2,
      costs: { search: '0.012' },
      costBreakdown: { successful: '0.008', failed: '0.004', shared: '0', unknownByBucket: { successful: 0, failed: 1, shared: 0 } },
      unknownCosts: 1,
    });
  });

  it('fills a deficit larger than one model batch under the same report run', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValueOnce(95).mockResolvedValueOnce(150);
    generator.generate.mockReset().mockImplementation((_user, _channel, count: number) =>
      Promise.resolve({ generated: Array.from({ length: count }, () => ({ imageUrl: 'stored', mediaReadiness: 'READY' })),
        failures: [], runId: 'test', version: 1 }));
    testRuns.reviewPublication.mockReset().mockImplementation((_user, _channel, _run, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: 'saved' })) }));
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(generator.generate.mock.calls.map((args) => args.slice(2))).toEqual([
      ...[10, 10, 10, 10, 10, 5].map((n) => [n, 'AUTOMATIC', 'run']),
    ]);
    expect(result).toMatchObject({ generated: 55, readyDrafts: 150, errors: [] });
  });

  it('keeps ready drafts and reports failures without buying replacement slots in the same run', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValueOnce(98).mockResolvedValueOnce(148);
    const ready = { imageUrl: 'stored', mediaReadiness: 'READY' };
    generator.generate.mockReset()
      .mockResolvedValueOnce({
        generated: [ready, ready], failures: [
          { code: 'AI_POSTING_IMAGE_PROVIDER_FAILED' },
          { code: 'AI_POSTING_IMAGE_QUALITY_INVALID' },
        ],
        runId: 'first-batch', version: 1,
      })
      .mockResolvedValue({ generated: [], failures: [], runId: 'next', version: 1 });
    testRuns.reviewPublication.mockReset().mockImplementation((_user, _channel, run, index: number, version: number) =>
      Promise.resolve({
        version: version + 1,
        publications: Array.from({ length: index + 1 }, (_, i) => ({ savedPostId: `${run}-${i}` })),
      }));

    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(generator.generate.mock.calls.map((args) => args.slice(2))).toEqual([
      [10, 'AUTOMATIC', 'run'], [10, 'AUTOMATIC', 'run'],
    ]);
    expect(result).toMatchObject({ generated: 2, readyDrafts: 148, status: 'PARTIAL' });
  });

  it('schedules complete editor drafts while automatic AI is disabled', async () => {
    const { service, prisma, publication, generator } = make();
    prisma.aiWorkspaceConfig.findUnique.mockResolvedValue({
      enabled: true,
      automaticEnabled: false,
    });
    prisma.telegramManagedPost.count.mockResolvedValue(1);
    prisma.telegramManagedPost.findMany.mockResolvedValue([
      { id: 'editor-draft' },
    ]);
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(result).toMatchObject({ scheduled: 1, generated: 0 });
    expect(publication.scheduleManagedPost).toHaveBeenCalledWith(
      'owner',
      'channel',
      'editor-draft',
      expect.anything(),
      undefined,
      false,
    );
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it('reserves slots across the calendar for fresh drafts even when older stock can fill every slot', async () => {
    const { service, prisma, generator, publication, calendar, testRuns } = make();
    const slots = [slot(1), slot(2), slot(3), slot(4)];
    calendar.occurrencesByChannels.mockResolvedValue({ channel: slots });
    prisma.telegramManagedPost.count.mockResolvedValue(102);
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce([
      { id: 'old-1' }, { id: 'old-2' },
    ]);
    generator.generate.mockReset().mockImplementation((_user, _channel, count: number) =>
      Promise.resolve({ generated: Array.from({ length: count }, () => ({ imageUrl: 'stored-image', mediaReadiness: 'READY' })),
        failures: [], runId: 'test-run', version: 1 }));
    let sequence = 0;
    testRuns.reviewPublication.mockReset().mockImplementation((_user, _channel, _run, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: `new-${++sequence}` })) }));

    const report = await service.run('workspace', 'channel', 'run', 'worker');
    expect(report).toMatchObject({ scheduled: 4, errorCount: 0 });
    const placed = publication.scheduleManagedPost.mock.calls.map((call) => {
      const [, , postId, payload] = call as unknown as [string, string, string, { scheduledAt: string }];
      return [postId, payload.scheduledAt];
    });
    expect(placed.slice(0, 2)).toEqual([
      ['old-1', slots[0].scheduledAt],
      ['old-2', slots[2].scheduledAt],
    ]);
    expect(placed.slice(2).map(([, at]) => at)).toEqual([slots[1].scheduledAt, slots[3].scheduledAt]);
    expect(placed[2][0]).toMatch(/^new-/);
    expect(report.reportPostIds).toContain(placed[2][0]);
    expect(report.reportPostIds).toContain(placed[3][0]);
    expect(report.reportPostIds).toHaveLength(report.generated);
  });

  it.each([
    { override: undefined, target: 150, threshold: 100 },
    { override: 225, target: 225, threshold: 150 },
  ])(
    'tops stock up to $target and stays idle at $threshold',
    async ({ override, target, threshold }) => {
      const { service, prisma, calendar, generator, testRuns } = make();
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
        id: 'settings',
        mode: 'AUTOPILOT',
        draftExpirationDays: 60,
        configuration: { autopilotStockTarget: override },
      });
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
      let stock = 39;
      prisma.telegramManagedPost.count.mockImplementation(() =>
        Promise.resolve(stock),
      );
      generator.generate
        .mockReset()
        .mockImplementation((_user, _channel, count: number) => {
          stock += count;
          return Promise.resolve({
            generated: Array.from({ length: count }, () => ({
              imageUrl: 's',
              mediaReadiness: 'READY',
            })),
            failures: [],
            runId: 't',
            version: 1,
          });
        });
      testRuns.reviewPublication
        .mockReset()
        .mockImplementation((_u, _c, _r, index: number, version: number) => {
          return Promise.resolve({
            version: version + 1,
            publications: Array.from({ length: index + 1 }, () => ({
              savedPostId: `saved-${index}`,
            })),
          });
        });
      await expect(
        service.run('workspace', 'channel', 'run', 'worker'),
      ).resolves.toMatchObject({
        generated: target - 39,
        readyDrafts: target,
        topUpPending: false,
      });
      const batchSizes = generator.generate.mock.calls.map(
        ([, , count]) => count as number,
      );
      expect(batchSizes.reduce((sum, count) => sum + count, 0)).toBe(
        target - 39,
      );
      expect(Math.max(...batchSizes)).toBe(10);
      generator.generate.mockClear();
      await expect(
        service.run('workspace', 'channel', 'repeat', 'worker'),
      ).resolves.toMatchObject({
        generated: 0,
        readyDrafts: target,
      });
      stock = threshold;
      await expect(
        service.run('workspace', 'channel', 'run-2', 'worker'),
      ).resolves.toMatchObject({ generated: 0, scheduled: 0 });
      expect(generator.generate).not.toHaveBeenCalled();
      stock = threshold - 1;
      await expect(
        service.run('workspace', 'channel', 'run-3', 'worker'),
      ).resolves.toMatchObject({
        generated: target - threshold + 1,
        readyDrafts: target,
      });
    },
  );

  it.each([[true, 30], [false, 20]])(
    'uses the same Bot API opt-in (%s) for coverage and scheduling',
    async (autopilotScheduleViaBot, expectedDays) => {
      const { service, prisma, calendar, publication } = make();
      const settings = { id: 'settings', mode: 'AUTOPILOT', draftExpirationDays: 60 };
      prisma.telegramAiPostingSettings.findFirst
        .mockResolvedValueOnce({
          ...settings,
          configuration: { autopilotCoverageDays: 30, autopilotScheduleViaBot },
        })
        .mockResolvedValue({
          ...settings,
          configuration: { autopilotCoverageDays: 30, autopilotScheduleViaBot: !autopilotScheduleViaBot },
        });
      prisma.telegramChannel.findFirst.mockResolvedValue({
        title: 'Editorial',
        aiPostingSettings: { configuration: { autopilotScheduleViaBot: !autopilotScheduleViaBot } },
      });
      prisma.telegramManagedPost.count.mockResolvedValue(225);
      prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'draft' }]);
      const occurrence = slot(2);
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [occurrence] });

      await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({
        targetCoverageDays: expectedDays,
      });
      const query = calendar.occurrencesByChannels.mock.calls[0][1] as { from: string; to: string };
      expect(Date.parse(query.to) - Date.parse(query.from)).toBe(expectedDays * 86_400_000);
      expect(publication.scheduleManagedPost).toHaveBeenCalledTimes(1);
      expect(publication.scheduleManagedPost).toHaveBeenCalledWith(
        'owner', 'channel', 'draft', expect.objectContaining({ scheduledAt: occurrence.scheduledAt }),
        undefined, autopilotScheduleViaBot,
      );
    },
  );

  it('resumes an interrupted top-up above the restart threshold, then stops at the target', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings',
      mode: 'AUTOPILOT',
      aiMonthlyBudget: new Prisma.Decimal(20),
      draftExpirationDays: 60,
      configuration: { autopilotStockTarget: 225 },
      autopilotLastSummary: { topUpPending: true },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    let stock = 185;
    prisma.telegramManagedPost.count.mockImplementation(() =>
      Promise.resolve(stock),
    );
    generator.generate
      .mockReset()
      .mockImplementation((_user, _channel, count: number) => {
        stock += count;
        return Promise.resolve({
          generated: Array.from({ length: count }, () => ({
            imageUrl: 's',
            mediaReadiness: 'READY',
          })),
          failures: [],
          runId: 't',
          version: 1,
        });
      });
    testRuns.reviewPublication
      .mockReset()
      .mockImplementation((_u, _c, _r, index: number, version: number) =>
        Promise.resolve({
          version: version + 1,
          publications: Array.from({ length: index + 1 }, () => ({
            savedPostId: `r-${index}`,
          })),
        }),
      );
    await expect(
      service.run('workspace', 'channel', 'run', 'worker'),
    ).resolves.toMatchObject({
      generated: 40,
      readyDrafts: 225,
      topUpPending: false,
    });
  });

  const batchRunId = 'manual-batch-' + 'a'.repeat(40);

  it('drops a budgeted batch with an invalid run ID without dispatching generation', async () => {
    const { service, prisma, calendar, generator } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', draftExpirationDays: 60,
      autopilotLastSummary: { cappedBatchRequest: { count: 10, runId: 'invalid' } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(145);
    await expect(service.run('workspace', 'channel', 'run', 'worker'))
      .resolves.toMatchObject({ generated: 0, errors: ['AI_BUDGET_OR_QUOTA'] });
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it.each([false, true])('clears the request and generates ten drafts above the stock target (budgeted=%s)', async (budgeted) => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: budgeted
        ? { cappedBatchRequest: { count: 10, runId: batchRunId } }
        : { batchRequest: { count: 10 } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    let stock = 145;
    prisma.telegramManagedPost.count.mockImplementation(() => Promise.resolve(stock));
    generator.generate.mockReset().mockImplementation((_user, _channel, count: number) => {
      stock += count;
      return Promise.resolve({ generated: Array.from({ length: count }, () => ({ imageUrl: 's', mediaReadiness: 'READY' })),
        failures: [], runId: 't', version: 1 });
    });
    testRuns.reviewPublication.mockReset().mockImplementation((_u, _c, _r, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: `b-${index}` })) }));
    const result = await service.run('workspace', 'channel', budgeted ? batchRunId : 'run', 'worker');
    expect(result).toMatchObject({ generated: 10, readyDrafts: 155, topUpPending: false, errors: [] });
    expect(result).not.toHaveProperty('batchRequest');
    expect(generator.generate).toHaveBeenCalledTimes(1);
    expect(generator.generate.mock.calls[0][2]).toBe(10);
    if (budgeted) {
      expect(prisma.telegramAiPostingSettings.updateMany).not.toHaveBeenCalled();
    } else {
      expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ autopilotLeaseOwner: 'worker', autopilotLeaseExpiresAt: { gt: expect.any(Date) } }),
        data: { autopilotLastSummary: {} },
      });
      expect(prisma.telegramAiPostingSettings.updateMany.mock.invocationCallOrder[0])
        .toBeLessThan(generator.generate.mock.invocationCallOrder[0]);
    }
  });

  it('does not spend on a batch request when the lease was lost before the request could be consumed', async () => {
    const { service, prisma, calendar, generator } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 10 } },
    });
    prisma.telegramAiPostingSettings.updateMany.mockResolvedValue({ count: 0 });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(145);
    await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({ status: 'STOPPED', generated: 0 });
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it('stops a capped postcard channel before text generation or photo substitution', async () => {
    const { service, prisma, generator } = make();
    prisma.telegramChannel.findFirst.mockResolvedValue({ title: 'Улюблені листівки' });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      autopilotLastSummary: { cappedBatchRequest: { count: 10, runId: batchRunId } },
    });
    await expect(service.run('workspace', 'channel', batchRunId, 'worker')).resolves.toMatchObject({
      status: 'FAILED', errors: ['AI_POSTING_BATCH_POSTCARD_UNSUPPORTED'],
    });
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it.each([23, 180])('splits a capped %i-draft request into portions under its one run ID', async (count) => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', draftExpirationDays: 60,
      autopilotLastSummary: { cappedBatchRequest: { count, runId: batchRunId } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(145);
    generator.generate.mockReset().mockImplementation(async (_user, _channel, count: number) => ({
      generated: Array.from({ length: count }, () => ({ imageUrl: 's', mediaReadiness: 'READY' })),
      failures: [], runId: 't', version: 1,
    }));
    testRuns.reviewPublication.mockReset().mockImplementation(async (_u, _c, _r, index: number, version: number) =>
      ({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: 'draft' })) }));
    await expect(service.run('workspace', 'channel', batchRunId, 'worker')).resolves.toMatchObject({ generated: count });
    const portions = Array.from({ length: Math.ceil(count / 10) }, (_, index) =>
      [Math.min(10, count - index * 10), { id: batchRunId, leaseOwner: 'worker' }]);
    expect(generator.generate.mock.calls.map((call) => [call[2], call[4]])).toEqual(portions);
  });

  it('replaces rejected drafts of an owner batch until ten are saved, within twice the attempts', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 10, runId: batchRunId } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    let stock = 145;
    prisma.telegramManagedPost.count.mockImplementation(() => Promise.resolve(stock));
    // Only 40% of the requested drafts survive the image review.
    generator.generate.mockReset().mockImplementation((_user, _channel, count: number) => {
      const kept = Math.max(1, Math.ceil(count * 0.4));
      stock += kept;
      return Promise.resolve({
        generated: Array.from({ length: kept }, () => ({ imageUrl: 's', mediaReadiness: 'READY' })),
        failures: Array.from({ length: count - kept }, () => ({ code: 'AI_POSTING_IMAGE_QUALITY_INVALID' })),
        runId: 't', version: 1,
      });
    });
    let saved = 0;
    testRuns.reviewPublication.mockReset().mockImplementation((_u, _c, _r, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: `s-${saved++}` })) }));
    const result = await service.run('workspace', 'channel', batchRunId, 'worker');
    expect(result.generated).toBe(10);
    const attempted = generator.generate.mock.calls.reduce((sum, args) => sum + (args[2] as number), 0);
    expect(generator.generate.mock.calls.length).toBeGreaterThan(1);
    expect(attempted).toBeGreaterThanOrEqual(10);
    expect(attempted).toBeLessThanOrEqual(20);
  });

  it('spends at most twice the requested attempts when only one draft per portion survives', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 10, runId: batchRunId } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(145);
    generator.generate.mockReset().mockImplementation((_u, _c, count: number) => Promise.resolve({
      generated: [{ imageUrl: 's', mediaReadiness: 'READY' }],
      failures: Array.from({ length: count - 1 }, () => ({ code: 'AI_POSTING_IMAGE_QUALITY_INVALID' })), runId: 't', version: 1,
    }));
    let saved = 0;
    testRuns.reviewPublication.mockReset().mockImplementation((_u, _c, _r, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: `s-${saved++}` })) }));
    const result = await service.run('workspace', 'channel', batchRunId, 'worker');
    expect(generator.generate.mock.calls.reduce((sum, args) => sum + (args[2] as number), 0)).toBe(20);
    expect(result.generated).toBeGreaterThan(0);
    expect(result.generated).toBeLessThan(10);
  });

  it('stops an owner batch at twice the requested attempts even if every draft is rejected', async () => {
    const { service, prisma, calendar, generator } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 10 } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(145);
    generator.generate.mockReset().mockImplementation((_u, _c, count: number) => Promise.reject(new BadGatewayException({
      code: 'AI_POSTING_NO_DRAFTS_CREATED', failures: Array.from({ length: count }, () => ({ code: 'AI_POSTING_IMAGE_QUALITY_INVALID' })),
    })));
    await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({ generated: 0, reportPostIds: [], errorCount: 10 });
    expect(generator.generate.mock.calls.reduce((sum, args) => sum + (args[2] as number), 0)).toBeLessThanOrEqual(10);
  });

  it('ignores a malformed batch request and a batch request in review-only mode', async () => {
    for (const [mode, summary] of [['AUTOPILOT', { batchRequest: { count: 11 } }], ['REVIEW', { batchRequest: { count: 10 } }]] as const) {
      const { service, prisma, calendar, generator } = make();
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
        id: 'settings', mode, aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60, autopilotLastSummary: summary,
      });
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
      prisma.telegramManagedPost.count.mockResolvedValue(150);
      await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({ generated: 0 });
      expect(generator.generate).not.toHaveBeenCalled();
    }
  });

  it('is idempotent: a run at stock at or above the restart threshold generates nothing', async () => {
    for (const stock of [150, 139, 100]) {
      const { service, prisma, calendar, generator } = make();
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
      prisma.telegramManagedPost.count.mockResolvedValue(stock);
      await expect(service.run('workspace', 'channel', 'run', 'worker'))
        .resolves.toMatchObject({ generated: 0, scheduled: 0, errors: [] });
      expect(generator.generate).not.toHaveBeenCalled();
    }
  });

  it('fills all due vacancies from existing drafts when no generation is needed', async () => {
    const { service, prisma, generator, publication, calendar } = make();
    const slots = [slot(1), slot(2), slot(3), slot(4)];
    calendar.occurrencesByChannels.mockResolvedValue({ channel: slots });
    prisma.telegramManagedPost.count.mockResolvedValueOnce(154).mockResolvedValueOnce(150);
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce(
      slots.map((_, index) => ({ id: `ready-${index + 1}` })),
    );

    await expect(service.run('workspace', 'channel', 'run', 'worker'))
      .resolves.toMatchObject({ scheduled: 4, generated: 0, readyDrafts: 150 });
    expect(generator.generate).not.toHaveBeenCalled();
    expect(publication.scheduleManagedPost).toHaveBeenCalledTimes(4);
  });

  it('does no generation or scheduling when inventory is full and only later slots are vacant', async () => {
    const { service, prisma, generator, publication, calendar } = make();
    prisma.telegramManagedPost.count.mockResolvedValue(150);
    calendar.occurrencesByChannels.mockResolvedValue({
      channel: [slot(1, 'CONTENT', 'OCCUPIED'), slot(11)],
    });
    const run = await service.run('workspace', 'channel', 'run', 'worker');
    expect(run).toMatchObject({
      status: 'COMPLETED',
      generated: 0,
      scheduled: 0,
      readyDrafts: 150,
      nextCheckHours: 24,
    });
    expect(generator.generate).not.toHaveBeenCalled();
    expect(publication.scheduleManagedPost).not.toHaveBeenCalled();
  });

  it('finishes a previously started refill after the first ten days are covered', async () => {
    const { service, prisma, calendar, publication } = make();
    const through = future(18);
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings',
      mode: 'AUTOPILOT',
      aiMonthlyBudget: new Prisma.Decimal(20),
      draftExpirationDays: 60,
      autopilotLastSummary: { refillThrough: through },
    });
    prisma.telegramManagedPost.count.mockResolvedValue(160);
    prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'existing' }]);
    calendar.occurrencesByChannels.mockResolvedValue({
      channel: [slot(1, 'CONTENT', 'OCCUPIED'), slot(13)],
    });
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(calendar.occurrencesByChannels).toHaveBeenCalledWith(
      'owner',
      expect.objectContaining({ to: through }),
    );
    expect(publication.scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(result.refillThrough).toBeNull();
  });

  it('stops before spending if its lease was replaced or the channel was disabled', async () => {
    const { service, prisma, generator, calendar } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(null);
    await expect(
      service.run('workspace', 'channel', 'run', 'old'),
    ).resolves.toMatchObject({ status: 'STOPPED' });
    expect(prisma.telegramAiPostingSettings.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ...scope,
          autopilotEnabled: true,
          autopilotLeaseOwner: 'old',
          autopilotLeaseExpiresAt: { gt: expect.any(Date) },
        }),
      }),
    );
    expect(generator.generate).not.toHaveBeenCalled();
    expect(calendar.occurrencesByChannels).not.toHaveBeenCalled();
  });

  it('does not spend if the assigned publication plan has no content slots', async () => {
    const { service, prisma, generator, publication } = make();
    prisma.telegramChannelPublicationScheduleAssignment.findFirst.mockResolvedValue(
      null,
    );
    await expect(
      service.run('workspace', 'channel', 'run', 'worker'),
    ).resolves.toMatchObject({
      status: 'FAILED',
      errors: ['PUBLICATION_PLAN_REQUIRED'],
      errorCount: 1,
    });
    expect(generator.generate).not.toHaveBeenCalled();
    expect(publication.scheduleManagedPost).not.toHaveBeenCalled();
  });
});

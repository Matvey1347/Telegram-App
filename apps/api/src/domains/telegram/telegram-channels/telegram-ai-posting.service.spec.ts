import { readAutopilotStockTarget } from './telegram-ai-posting-autopilot-policy';
import { BadRequestException } from '@nestjs/common';
import { TelegramAiPostingService } from './telegram-ai-posting.service';
import { telegramAiPostingMediaPreferences } from './telegram-ai-posting-media-preferences';

describe('TelegramAiPostingService', () => {
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-a'),
  };
  const prisma = {
    telegramChannel: { findFirst: jest.fn() },
    telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
    telegramAiPostingSettings: {
      findFirst: jest.fn(),
      upsert: jest.fn(),
      updateMany: jest.fn(),
    },
    icon: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
    $transaction: jest.fn((callback: (tx: unknown) => unknown) =>
      callback(prisma),
    ),
  };
  const contentModel = {
    read: jest.fn().mockResolvedValue({
      idea: { audience: 'Readers', valueProposition: 'Practical advice', language: 'en' },
      spheres: [],
      rubrics: [],
      lengths: [],
    }),
    replace: jest.fn(),
  };
  const service = new TelegramAiPostingService(
    prisma as never,
    workspace as never,
    contentModel as never,
  );

  beforeEach(() => jest.clearAllMocks());

  it('keeps a legacy amount disabled until explicitly enabled and preserves it when omitted', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a', language: 'en' });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce({ aiDailyBudget: '3.50', aiDailyBudgetEnabled: false });
    await expect(service.get('user-a', 'channel-a')).resolves.toMatchObject({ configuration: { aiDailyBudget: '3.5', aiDailyBudgetEnabled: false } });
    prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 1, aiDailyBudget: '3.50', aiDailyBudgetEnabled: false }]);
    await service.save('user-a', 'channel-a', { configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid' } });
    expect(prisma.telegramAiPostingSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.not.objectContaining({ aiDailyBudget: expect.anything(), aiDailyBudgetEnabled: expect.anything() }) }));
    prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 1, aiDailyBudget: '3.50', aiDailyBudgetEnabled: false }]);
    await service.save('user-a', 'channel-a', { configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', aiDailyBudgetEnabled: true } });
    expect(prisma.telegramAiPostingSettings.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: expect.objectContaining({ aiDailyBudgetEnabled: true }) }));
  });

  it('rejects enabling the daily limit without an amount', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(service.save('user-a', 'channel-a', { configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', aiDailyBudgetEnabled: true } })).rejects.toThrow('AI_POSTING_DAILY_BUDGET_INVALID');
  });

  it.each(['-1', '1e2', '1.0000000000001', '1000000000000', 'NaN'])('rejects invalid daily budget %s', async (aiDailyBudget) => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    await expect(service.save('user-a', 'channel-a', { configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', aiDailyBudget } })).rejects.toThrow('AI_POSTING_DAILY_BUDGET_INVALID');
  });

  it.each([
    [true, undefined, true],
    [undefined, true, true],
    [false, true, false],
  ])('round-trips article headings for supplied value %p and stored value %p', async (boldHeading, stored, expected) => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 1, boldHeading: stored }]);
    prisma.telegramAiPostingSettings.upsert.mockImplementationOnce(({ create }) => {
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce(create);
      return Promise.resolve(create);
    });

    await expect(service.save('user-a', 'channel-a', {
      configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', boldHeading },
    })).resolves.toMatchObject({ configuration: { boldHeading: expected } });
    await expect(service.get('user-a', 'channel-a')).resolves.toMatchObject({
      configuration: { boldHeading: expected },
    });
  });

  it.each([[true, false], [false, true]])('ignores imported daily budget while preserving the current setting (%p to %p)', async (currentEnabled, importedEnabled) => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ configurationVersion: 1, aiDailyBudget: '3.50', aiDailyBudgetEnabled: currentEnabled });
    prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 1, aiDailyBudget: '3.50', aiDailyBudgetEnabled: currentEnabled }]);
    const result = await service.importSettings('user-a', 'channel-a', { schemaVersion: 2, configuration: { topic: 'New', aiDailyBudget: '9', aiDailyBudgetEnabled: importedEnabled } });
    expect(result.report.ignoredFields).toEqual(expect.arrayContaining(['aiDailyBudget', 'aiDailyBudgetEnabled']));
    expect(prisma.telegramAiPostingSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ aiDailyBudget: '3.5', aiDailyBudgetEnabled: currentEnabled }) }));
  });

  it('imports a channel stock target and serves it in AI Posting settings', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-a',
      language: 'en',
    });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce(null);
    prisma.$queryRaw.mockResolvedValueOnce([]);
    prisma.telegramAiPostingSettings.upsert.mockImplementationOnce(
      ({ create }: { create: { configuration: Record<string, unknown> } }) => {
        prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce(
          create,
        );
        return Promise.resolve(create);
      },
    );

    await expect(
      service.importSettings('user-a', 'channel-a', {
        schemaVersion: 2,
        configuration: { autopilotStockTarget: 225 },
      }),
    ).resolves.toMatchObject({
      saved: {
        configuration: { autopilotStockTarget: 225, historyMode: 'all' },
      },
      report: { ignoredFields: [] },
    });
    await expect(service.get('user-a', 'channel-a')).resolves.toMatchObject({
      configuration: { autopilotStockTarget: 225 },
    });
  });

  it.each([100, 600, 700])('accepts the stock target %p', async (autopilotStockTarget) => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    prisma.$queryRaw.mockResolvedValueOnce([]);
    prisma.telegramAiPostingSettings.upsert.mockImplementationOnce(({ create }) => Promise.resolve(create));
    const saved = await service.save('user-a', 'channel-a', {
      configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', autopilotStockTarget },
    });
    expect((saved.configuration as Record<string, unknown>).autopilotStockTarget).toBe(autopilotStockTarget);
  });

  it.each([99, 701, 225.5, '225', null])(
    'rejects the invalid stock target %p before saving',
    async (autopilotStockTarget) => {
      prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
      await expect(
        service.save('user-a', 'channel-a', {
          configuration: {
            historyMode: 'all',
            hashtags: 'disabled',
            imageMode: 'hybrid',
            autopilotStockTarget,
          },
        }),
      ).rejects.toThrow('AI_POSTING_AUTOPILOT_STOCK_TARGET_INVALID');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each([30, 400])('imports a %p-day Bot API coverage horizon together with the channel move', async (autopilotCoverageDays) => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce(null);
    prisma.$queryRaw.mockResolvedValueOnce([]);
    prisma.telegramAiPostingSettings.upsert.mockImplementationOnce(({ create }) => {
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce(create);
      return Promise.resolve(create);
    });

    await expect(service.importSettings('user-a', 'channel-a', {
      schemaVersion: 2,
      configuration: { autopilotScheduleViaBot: true, autopilotCoverageDays },
    })).resolves.toMatchObject({
      saved: { configuration: { autopilotScheduleViaBot: true, autopilotCoverageDays } },
      report: { ignoredFields: [] },
    });
    await expect(service.get('user-a', 'channel-a')).resolves.toMatchObject({
      configuration: { autopilotScheduleViaBot: true, autopilotCoverageDays },
    });
  });

  it.each([19, 401, 25.5, '30', null])(
    'rejects the invalid coverage horizon %p before saving',
    async (autopilotCoverageDays) => {
      prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
      await expect(service.save('user-a', 'channel-a', {
        configuration: {
          historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', autopilotCoverageDays,
        },
      })).rejects.toThrow('AI_POSTING_AUTOPILOT_COVERAGE_DAYS_INVALID');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each([[true, false, true], [undefined, true, true], [false, true, false]])(
    'saves Bot API opt-in %p with existing setting %p',
    async (autopilotScheduleViaBot, stored, expected) => {
      prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
      prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 1, autopilotScheduleViaBot: stored }]);
      await service.save('user-a', 'channel-a', {
        configuration: {
          historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', autopilotScheduleViaBot,
        },
      });
      expect(prisma.telegramAiPostingSettings.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: expect.objectContaining({
            configuration: expect.objectContaining({ autopilotScheduleViaBot: expected }),
          }),
        }),
      );
    },
  );

  it('creates the first settings without Bot API delivery when the field is omitted', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await service.save('user-a', 'channel-a', {
      configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid' },
      expectedConfigurationVersion: 1,
    });
    expect(prisma.telegramAiPostingSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          configuration: expect.objectContaining({ autopilotScheduleViaBot: false }),
        }),
      }),
    );
  });

  it.each([[true, undefined, true], [undefined, true, true], [false, true, false], [undefined, undefined, undefined]])(
    'round-trips the stock-only option %p with existing setting %p',
    async (autopilotStockOnly, stored, expected) => {
      prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a', language: 'en' });
      prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 1, autopilotStockOnly: stored }]);
      prisma.telegramAiPostingSettings.upsert.mockImplementationOnce(({ update }) => {
        prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce(update);
        return Promise.resolve(update);
      });
      const saved = await service.save('user-a', 'channel-a', {
        configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', autopilotStockOnly },
      });
      const read = await service.get('user-a', 'channel-a');
      expect((saved.configuration as Record<string, unknown>).autopilotStockOnly).toBe(expected);
      expect(read.configuration.autopilotStockOnly).toBe(expected);
    },
  );

  it.each([[true, undefined, true], [undefined, true, true], [false, true, false], [undefined, undefined, undefined]])(
    'round-trips the evergreen option %p with existing setting %p',
    async (autopilotEvergreen, stored, expected) => {
      prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a', language: 'en' });
      prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 1, autopilotEvergreen: stored }]);
      prisma.telegramAiPostingSettings.upsert.mockImplementationOnce(({ update }) => {
        prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce(update);
        return Promise.resolve(update);
      });
      const saved = await service.save('user-a', 'channel-a', {
        configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', autopilotEvergreen },
      });
      const read = await service.get('user-a', 'channel-a');
      expect((saved.configuration as Record<string, unknown>).autopilotEvergreen).toBe(expected);
      expect((read.configuration as Record<string, unknown>).autopilotEvergreen).toBe(expected);
    },
  );

  it('rejects a non-boolean evergreen option before saving', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    await expect(service.save('user-a', 'channel-a', {
      configuration: { autopilotEvergreen: 'true' },
    })).rejects.toThrow('AI_POSTING_AUTOPILOT_EVERGREEN_INVALID');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  const since = '2026-12-23T00:00:00.000Z';
  it.each([
    [since, undefined, since],
    [undefined, since, since],
    [null, since, undefined],
    [undefined, undefined, undefined],
  ])(
    'round-trips the autopilot draft cut-off %p with existing setting %p',
    async (autopilotDraftsSince, stored, expected) => {
      prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a', language: 'en' });
      prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 1, autopilotDraftsSince: stored }]);
      prisma.telegramAiPostingSettings.upsert.mockImplementationOnce(({ update }) => {
        prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce(update);
        return Promise.resolve(update);
      });
      const saved = await service.save('user-a', 'channel-a', {
        configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', autopilotDraftsSince },
      });
      const read = await service.get('user-a', 'channel-a');
      expect((saved.configuration as Record<string, unknown>).autopilotDraftsSince).toBe(expected);
      expect((read.configuration as Record<string, unknown>).autopilotDraftsSince).toBe(expected);
    },
  );

  const batch = { firstRunOn: '2027-01-08', firstThrough: '2027-01-30' };
  it.each([
    [batch, undefined, batch, true],
    [undefined, batch, batch, false],
    [{ ...batch }, batch, batch, false],
    [null, batch, undefined, true],
  ])(
    'saves the shared batch %p over %p and wakes the autopilot only for new dates',
    async (autopilotSharedBatch, stored, expected, wakes) => {
      prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a', language: 'en' });
      prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 1, autopilotSharedBatch: stored }]);
      prisma.telegramAiPostingSettings.upsert.mockImplementationOnce(({ update }) => Promise.resolve(update));
      prisma.telegramAiPostingSettings.updateMany.mockClear();
      const saved = await service.save('user-a', 'channel-a', {
        configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', autopilotSharedBatch },
      });
      expect((saved.configuration as Record<string, unknown>).autopilotSharedBatch).toEqual(expected);
      expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenCalledTimes(wakes ? 1 : 0);
    },
  );

  it('rejects unreadable shared batch dates before saving', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    await expect(service.save('user-a', 'channel-a', {
      configuration: { autopilotSharedBatch: { firstRunOn: '2027-01-30', firstThrough: '2027-01-08' } },
    })).rejects.toThrow('AI_POSTING_AUTOPILOT_SHARED_BATCH_INVALID');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // Even a few seconds ahead would let drafts generated meanwhile slip past the cut-off.
  it.each(['yesterday', '2026-12-23', 5, new Date(Date.now() + 30_000).toISOString()])(
    'rejects the autopilot draft cut-off %p before saving',
    async (autopilotDraftsSince) => {
      prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
      await expect(service.save('user-a', 'channel-a', {
        configuration: { autopilotDraftsSince },
      })).rejects.toThrow('AI_POSTING_AUTOPILOT_DRAFTS_SINCE_INVALID');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('rejects a non-boolean stock-only option before saving', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    await expect(service.save('user-a', 'channel-a', {
      configuration: { autopilotStockOnly: 'true' },
    })).rejects.toThrow('AI_POSTING_AUTOPILOT_STOCK_ONLY_INVALID');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('imports edited media descriptions while retaining omitted references for an existing preference', async () => {
    const previous = { id: 'existing', name: 'Natural moments', emoji: '📷', references: ['https://media.example/reference.jpg'], description: 'Original' };
    const get = jest.spyOn(service, 'get').mockResolvedValue({
      configuration: { mediaPreferences: [previous] }, mode: 'TEST', draftExpirationDays: 30,
    } as never);
    const save = jest.spyOn(service, 'save').mockResolvedValue({} as never);
    try {
      await service.importSettings('user-a', 'channel-a', {
        schemaVersion: 2,
        configuration: { mediaPreferences: [{ id: 'new-id', name: 'Natural moments', description: 'Updated' }] },
      });
      expect(save).toHaveBeenCalledWith('user-a', 'channel-a', expect.objectContaining({
        configuration: expect.objectContaining({ mediaPreferences: [{
          id: 'new-id', name: 'Natural moments', description: 'Updated',
          emoji: '📷', references: ['https://media.example/reference.jpg'],
        }] }),
      }));
    } finally {
      get.mockRestore();
      save.mockRestore();
    }
  });

  it('retains eleven imported media preferences for generation', () => {
    const mediaPreferences = Array.from({ length: 11 }, (_, i) => ({
      id: `preference-${i}`, name: `Preference ${i}`, description: '', emoji: '🎨', references: [],
    }));
    expect(telegramAiPostingMediaPreferences({ mediaPreferences })).toHaveLength(11);
    expect(telegramAiPostingMediaPreferences({ mediaPreferences })[10].id).toBe('preference-10');
  });

  it('rejects more than thirty media preferences before saving', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    const mediaPreferences = Array.from({ length: 31 }, (_, i) => ({
      id: `preference-${i}`, name: `Preference ${i}`, description: '', emoji: '🎨', references: [],
    }));
    await expect(service.save('user-a', 'channel-a', {
      configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', mediaPreferences },
    })).rejects.toThrow('AI_POSTING_MEDIA_PREFERENCES_INVALID');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('loads the editorial model and channel defaults in the settings read model', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-a',
      title: 'Example',
      username: 'example',
      language: 'en',
      niche: 'Technology',
      description: null,
      shortDescription: null,
      photoUrl: null,
      defaultInviteLink: { url: 'https://t.me/+mainInvite', isRevoked: false },
      publicInviteLink: { url: 'https://t.me/public_channel', isRevoked: false },
    });
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(null);

    const result = await service.get('user-a', 'channel-a');

    expect(result.configuration).toMatchObject({
      autopilotStockTarget: 150,
      audience: 'Readers',
      topic: 'Practical advice',
      language: 'en',
      spheres: [],
      rubrics: [],
    });
    expect(result.configuration.lengths).toHaveLength(4);
    expect(result.channel).toMatchObject({
      mainInviteLink: 'https://t.me/+mainInvite',
      publicInviteLink: 'https://t.me/public_channel',
    });
    expect(prisma.telegramChannel.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'channel-a', workspaceId: 'workspace-a' },
        select: expect.objectContaining({
          defaultInviteLink: { select: { url: true, isRevoked: true } },
          publicInviteLink: { select: { url: true, isRevoked: true } },
        }),
      }),
    );
  });

  it.each([-1, 100.5, '70', 101])('rejects the invalid hybrid share %p before writing settings', async (hybridSearchPercent) => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    await expect(service.save('user-a', 'channel-a', {
      configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid', hybridSearchPercent },
    })).rejects.toThrow('AI_POSTING_SEARCH_PERCENT_INVALID');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a stale settings version before replacing configuration or taxonomy', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-a' });
    prisma.$queryRaw.mockResolvedValueOnce([{ configurationVersion: 11 }]);
    await expect(service.save('user-a', 'channel-a', {
      expectedConfigurationVersion: 10,
      configuration: { historyMode: 'all', hashtags: 'disabled', imageMode: 'hybrid' },
    })).rejects.toThrow('AI_POSTING_SETTINGS_CHANGED');
    expect(prisma.telegramAiPostingSettings.upsert).not.toHaveBeenCalled();
    expect(contentModel.replace).not.toHaveBeenCalled();
  });

  it('rejects a since-history setting without a valid date', async () => {
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-a',
      title: 'Example',
      username: null,
      language: 'en',
      niche: null,
      description: null,
      shortDescription: null,
      photoUrl: null,
    });

    await expect(
      service.save('user-a', 'channel-a', {
        configuration: {
          historyMode: 'since',
          historyFrom: '',
          hashtags: 'disabled',
          imageMode: 'ai',
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('autopilot stock target', () => {
  it('accepts a reserve of 100 and keeps 150 as the default', () => {
    expect(readAutopilotStockTarget({ autopilotStockTarget: 100 })).toBe(100);
    expect(readAutopilotStockTarget({})).toBe(150);
  });
});

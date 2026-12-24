import { TelegramAiPostingAutopilotNotificationService } from './telegram-ai-posting-autopilot-notification.service';

type DeliveredReport = {
  body: string;
  metadata: { telegramHtml: string };
};

describe('TelegramAiPostingAutopilotNotificationService', () => {
  const setup = () => {
    const notify = jest.fn().mockResolvedValue({ failed: 0 });
    const prisma: any = {
      workspace: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({
            autopilotNotificationDestination: 'TELEGRAM_GROUP',
            autopilotErrorNotificationDestination: 'TELEGRAM_PRIVATE',
          }),
      },
      telegramChannel: {
        findFirst: jest
          .fn()
          .mockResolvedValue({
            id: 'channel',
            title: 'Editorial🍃',
            username: 'editorial_channel',
          }),
      },
      telegramAiPostingAutopilotStage: { create: jest.fn() },
    };
    const moduleRef: any = {
      resolve: jest.fn().mockResolvedValue({ notify }),
    };
    return {
      service: new TelegramAiPostingAutopilotNotificationService(
        prisma,
        moduleRef,
      ),
      notify,
      prisma,
    };
  };

  const scheduledSummary = {
    coverageDays: 4,
    targetCoverageDays: 14,
    criticalDraftThreshold: 10,
    readyDrafts: 3,
    generated: 2,
    scheduled: 3,
    scheduledInWindow: 8,
    errors: [],
    scheduleMode: 'LOCAL',
  };

  it.each([
    ['LOCAL', 3, ' · Bot API (локально)'],
    ['TELEGRAM_NATIVE', 3, ' · MTProto (нативно)'],
    ['MIXED', 3, ' · смешанно (Bot API + MTProto)'],
    ['NO_SCHEDULE', 0, ''],
    ['UNKNOWN', 3, ''],
  ])(
    'reports %s for %i newly scheduled posts',
    async (scheduleMode, scheduled, suffix) => {
      const { service, notify } = setup();
      await service.emitRunSummary('ws', 'channel', 'run', {
        ...scheduledSummary,
        scheduleMode,
        scheduled,
      });

      const [report] = notify.mock.calls[0] as [DeliveredReport];
      const line = `В расписании · +${scheduled}${suffix}`;
      expect(report.body.split('\n')).toContain(line);
      expect(report.metadata.telegramHtml).toContain(line);
    },
  );

  it('reports the combined and individual modes of scheduled posts', async () => {
    const { service, notify } = setup();
    await service.emitCombinedRunSummary('ws', [
      { channelId: 'local', runId: 'run-local', result: scheduledSummary },
      {
        channelId: 'native',
        runId: 'run-native',
        result: {
          ...scheduledSummary,
          scheduled: 2,
          scheduleMode: 'TELEGRAM_NATIVE',
        },
      },
      {
        channelId: 'idle',
        runId: 'run-idle',
        result: {
          ...scheduledSummary,
          scheduled: 0,
          scheduleMode: 'NO_SCHEDULE',
        },
      },
    ]);

    const [report] = notify.mock.calls[0] as [DeliveredReport];
    for (const line of [
      'В расписании · +5 · смешанно (Bot API + MTProto)',
      '+3 в расписании · Bot API (локально)',
      '+2 в расписании · MTProto (нативно)',
      '+0 в расписании · уточняется',
    ]) {
      expect(report.body).toContain(line);
      expect(report.metadata.telegramHtml).toContain(line);
    }
  });

  it('routes one compact report with errors to the chosen destination', async () => {
    const { service, notify } = setup();
    await service.emitRunSummary('ws', 'channel', 'run', {
      coverageDays: 4,
      targetCoverageDays: 14,
      criticalDraftThreshold: 10,
      readyDrafts: 3,
      generated: 2,
      errorCount: 2,
      scheduled: 3,
      scheduledInWindow: 8,
      scheduledThrough: '2026-12-03T17:00:00Z',
      channelTitle: 'Editorial',
      costs: { text: '0.003', search: '0.007' },
      unknownCosts: 1,
      costBreakdown: { successful: '0.003', failed: '0.007', shared: '0', unknownByBucket: { successful: 0, failed: 1, shared: 0 } },
      rubrics: ['Reader poll'],
      errors: ['AI_API_UNAVAILABLE'],
      scheduleMode: 'LOCAL',
    });

    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'WEEKLY_REPORT',
        destination: 'TELEGRAM_PRIVATE',
      }),
    );
    const report = notify.mock.calls.at(-1)?.[0];
    expect(report).toMatchObject({
      title: 'Editorial',
      metadata: { scheduled: 3 },
    });
    expect(report.body).toContain('Сохранено черновиков · 2');
    expect(report.metadata.telegramHtml).toContain(
      '<a href="https://t.me/editorial_channel">Editorial</a>',
    );
    expect(report.metadata.telegramHtml).toContain('<blockquote expandable>');
    for (const line of ['Расходы · $0.01', 'Ошибок · 2 · AI недоступен', 'Расходы на неудачные попытки · $0.01']) {
      expect(report.body).toContain(line);
      expect(report.metadata.telegramHtml).toContain(line);
    }
    expect(report.body).toContain('есть неподтверждённые расходы');
  });

  it('passes the origin of a scheduling failure to single and combined reports', async () => {
    const { service, notify } = setup();
    const result = {
      ...scheduledSummary, generated: 0, scheduled: 0, readyDrafts: 153, coverageDays: 1,
      scheduleMode: 'NO_SCHEDULE', errors: ['PUBLICATION_FAILED'], errorCount: 1, schedulingErrorCount: 1,
    };
    await service.emitRunSummary('ws', 'channel', 'run', result);
    await service.emitCombinedRunSummary('ws', [
      { channelId: 'a', runId: 'run-a', result },
      { channelId: 'b', runId: 'run-b', result: scheduledSummary },
    ]);
    const line = 'Ошибок планирования · 1 · не удалось поставить пост в расписание';
    expect(notify).toHaveBeenCalledTimes(2);
    for (const [report] of notify.mock.calls as [DeliveredReport][]) {
      expect(report.body.split('\n')).toContain(line);
      expect(report.metadata.telegramHtml).toContain(line);
    }
  });

  it('records notification errors without leaking the raw exception', async () => {
    const { service, notify, prisma } = setup();
    notify.mockRejectedValue(new Error('SMTP_PASSWORD=secret'));
    await service.emitRunSummary('ws', 'channel', 'run', {
      coverageDays: 14,
      targetCoverageDays: 14,
      criticalDraftThreshold: 1,
      readyDrafts: 4,
      generated: 0,
      scheduledInWindow: 10,
      errors: [],
      scheduleMode: 'TELEGRAM_NATIVE',
    });

    expect(prisma.telegramAiPostingAutopilotStage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          runId: 'run',
          stage: 'NOTIFICATIONS',
          errorMessage: 'AUTOPILOT_STAGE_FAILED',
        }),
      }),
    );
  });

  describe('posts link in the report heading', () => {
    const summary = {
      coverageDays: 4, targetCoverageDays: 14, criticalDraftThreshold: 10, readyDrafts: 3, generated: 2, scheduled: 0,
      scheduledInWindow: 8, scheduledThrough: null, channelTitle: 'Editorial', costs: { text: '0.003' }, unknownCosts: 0,
      errors: [], scheduleMode: 'LOCAL',
    };
    const html = async (frontendUrl?: string) => {
      const saved = process.env.FRONTEND_URL;
      if (frontendUrl === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = frontendUrl;
      try {
        const { service, notify } = setup();
        await service.emitRunSummary('ws', 'channel', 'run', summary as never);
        return notify.mock.calls.at(-1)?.[0].metadata.telegramHtml as string;
      } finally {
        if (saved === undefined) delete process.env.FRONTEND_URL;
        else process.env.FRONTEND_URL = saved;
      }
    };

    it('links "Posts" to the service in a browser for an HTTPS address', async () => {
      expect(await html('https://app.example')).toContain('<a href="https://app.example/telegram-posts/channel/ai-posting?autopilotRunId=run">Посты</a>');
    });

    it('adds no link for plain HTTP outside localhost or without any address, but allows a local stand', async () => {
      expect(await html('http://app.example')).not.toContain('Посты');
      expect(await html()).not.toContain('Посты');
      expect(await html('http://localhost:3310')).toContain('http://localhost:3310/telegram-posts/channel/ai-posting?autopilotRunId=run');
    });
  });
});

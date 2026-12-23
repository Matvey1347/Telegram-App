import { Prisma } from '@prisma/client';
import { TelegramAiPostingBackgroundRunService } from './telegram-ai-posting-background-run.service';
import { TelegramAiPostingRunStopped } from './telegram-ai-posting-progress';

type Report = {
  destination: string;
  title: string;
  body: string;
  html: string;
};

function setup(status = 'COMPLETED') {
  let deliver!: (report: Report) => void;
  const reported = new Promise<Report>((resolve) => (deliver = resolve));
  const reportManualRun = jest.fn(async (report: Report) => deliver(report));
  const prisma = {
    telegramAiPostingTestRun: {
      findUnique: jest.fn().mockResolvedValue({
        status,
        workspaceId: 'ws',
        workspace: {
          autopilotNotificationDestination: 'TELEGRAM_GROUP',
          autopilotErrorNotificationDestination: 'TELEGRAM_PRIVATE',
        },
        telegramChannel: { id: 'channel', title: 'Editorial', username: null },
      }),
    },
    aiOperation: {
      aggregate: jest.fn().mockResolvedValue({
        _sum: { actualCost: new Prisma.Decimal('1.234') },
      }),
      count: jest.fn().mockResolvedValue(0),
      groupBy: jest.fn().mockResolvedValue([
        { status: 'SUCCEEDED', _sum: { actualCost: new Prisma.Decimal('0.5') }, _count: { _all: 4 } },
        { status: 'FAILED', _sum: { actualCost: null }, _count: { _all: 1 } },
      ]),
    },
  };
  const generate = jest.fn();
  const service = new TelegramAiPostingBackgroundRunService(
    prisma as never,
    { generate } as never,
    { resolve: jest.fn().mockResolvedValue({ reportManualRun }) } as never,
  );
  const accept = (args: unknown[]) =>
    (args[8] as (id: string) => void)('run-1');
  return { service, generate, accept, prisma, reported, reportManualRun };
}

describe('TelegramAiPostingBackgroundRunService', () => {
  it('returns the run at once and reports finished drafts with their real cost', async () => {
    const { service, generate, accept, reported, prisma } = setup();
    generate.mockImplementation(async (...args: unknown[]) => {
      accept(args);
      return { generated: [{}, {}], failures: [] };
    });
    await expect(service.start('user', 'channel', 2)).resolves.toEqual({
      runId: 'run-1',
    });
    const report = await reported;
    expect(report).toMatchObject({
      destination: 'TELEGRAM_GROUP',
      title: 'Editorial',
    });
    expect(report.body).toContain('Посты сгенерированы · 2 из 2');
    expect(report.body).toContain('Расходы · $1.23');
    expect(report.body).toContain('Из них подписка ChatGPT · $0.50 по тарифам API, не списано · не выполнила запросов · 1');
    expect(prisma.aiOperation.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'ws', aiPostingTestRunId: 'run-1' },
      }),
    );
  });

  it('reports a failed batch to the error destination without raw error text', async () => {
    const { service, generate, accept, reported } = setup('FAILED');
    generate.mockImplementation(async (...args: unknown[]) => {
      accept(args);
      throw new Error('https://secret.example/token=abc');
    });
    await service.start('user', 'channel', 3);
    const report = await reported;
    expect(report.destination).toBe('TELEGRAM_PRIVATE');
    expect(report.body).toContain('Посты не сгенерированы');
    expect(report.body).toContain('Ошибок · 1');
    expect(report.html).not.toContain('secret.example');
  });

  it('stays silent for a stopped batch and passes on a refused start', async () => {
    const { service, generate, accept, reportManualRun } = setup();
    generate.mockImplementationOnce(async (...args: unknown[]) => {
      accept(args);
      throw new TelegramAiPostingRunStopped();
    });
    await service.start('user', 'channel', 1);
    generate.mockRejectedValueOnce(new Error('AI_POSTING_SETTINGS_REQUIRED'));
    await expect(service.start('user', 'channel', 1)).rejects.toThrow(
      'AI_POSTING_SETTINGS_REQUIRED',
    );
    await new Promise(setImmediate);
    expect(reportManualRun).not.toHaveBeenCalled();
  });
});

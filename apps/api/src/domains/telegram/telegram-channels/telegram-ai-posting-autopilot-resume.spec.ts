import { Prisma } from '@prisma/client';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramAiPostingAutopilotService } from './telegram-ai-posting-autopilot.service';
import { TelegramAiPostingService } from './telegram-ai-posting.service';

/** An interrupted top-up must continue even when stock is already above the restart threshold. */
describe('AI Posting Autopilot interrupted top-up', () => {
  function make() {
    const row: Record<string, any> = {
      id: 'settings',
      workspaceId: 'ws',
      telegramChannelId: 'channel',
      mode: 'AUTOPILOT',
      autopilotEnabled: true,
      configurationVersion: 1,
      draftExpirationDays: 60,
      aiMonthlyBudget: new Prisma.Decimal(20),
      configuration: { autopilotStockTarget: 225 },
      autopilotNextRunAt: new Date(0),
      autopilotRetryOfRunId: null,
      autopilotLeaseOwner: null,
      autopilotLeaseExpiresAt: null,
      autopilotLastSummary: null,
    };
    const state = { stock: 145 };
    const matches = (where: Record<string, any>) =>
      (!where.autopilotLeaseOwner ||
        where.autopilotLeaseOwner === row.autopilotLeaseOwner) &&
      (where.autopilotEnabled === undefined ||
        where.autopilotEnabled === row.autopilotEnabled) &&
      (!(where.autopilotNextRunAt instanceof Date) ||
        +where.autopilotNextRunAt === +row.autopilotNextRunAt);
    /** The due selection of processDueBatch: a run time in the past and no live lease. */
    const due = () =>
      row.autopilotEnabled &&
      +row.autopilotNextRunAt <= Date.now() &&
      (!row.autopilotLeaseExpiresAt ||
        +row.autopilotLeaseExpiresAt <= Date.now());
    const prisma = {
      telegramAiPostingSettings: {
        findMany: jest.fn(async () => (due() ? [{ ...row }] : [])),
        findFirst: jest.fn(async ({ where }) =>
          matches(where) ? { ...row } : null,
        ),
        updateMany: jest.fn(async ({ where, data }) => {
          if (!matches(where)) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        }),
      },
      workspaceMember: {
        findFirst: jest.fn(async () => ({ userId: 'owner' })),
      },
      telegramChannel: {
        findFirst: jest.fn(async () => ({ title: 'Editorial' })),
      },
      telegramChannelPublicationScheduleAssignment: {
        findFirst: jest.fn(async () => ({
          selectionMode: 'FULL',
          selectedSlots: [],
          schedule: { slots: [{ id: 'slot', time: '18:00' }] },
        })),
      },
      aiWorkspaceConfig: {
        findUnique: jest.fn(async () => ({
          enabled: true,
          automaticEnabled: true,
          aiPostingUnlimited: true,
        })),
      },
      aiCategoryConfig: { findMany: jest.fn(async () => [{}, {}, {}, {}]) },
      telegramManagedPost: {
        count: jest.fn(async () => state.stock),
        findMany: jest.fn(async () => []),
      },
      telegramAiPostingAutopilotRun: {
        create: jest.fn(async () => ({ id: 'run' })),
        update: jest.fn(),
        deleteMany: jest.fn(),
      },
      $transaction: jest.fn(
        async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma),
      ),
      telegramAiPostingAutopilotStage: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(async () => []),
        updateMany: jest.fn(async () => ({ count: 0 })),
      },
      $queryRaw: jest.fn(async () => []),
    };
    const batch = async (_user: string, _channel: string, count: number) => {
      state.stock += count;
      return {
        generated: Array.from({ length: count }, () => ({
          imageUrl: 's',
          mediaReadiness: 'READY',
        })),
        failures: [],
        runId: 't',
        version: 1,
      };
    };
    const generator = { generate: jest.fn(batch) };
    const testRuns = {
      reviewPublication: jest.fn(
        async (_u, _c, _r, index: number, version: number) => ({
          version: version + 1,
          publications: Array.from({ length: index + 1 }, () => ({
            savedPostId: `d-${index}`,
          })),
        }),
      ),
    };
    const channel = new TelegramAiPostingAutopilotChannelService(
      prisma as never,
      generator as never,
      testRuns as never,
      {
        occurrencesByChannels: jest.fn(async () => ({ channel: [] })),
      } as never,
      {} as never,
      { require: jest.fn() } as never,
    );
    const moduleRef = {
      registerRequestByContextId: jest.fn(),
      resolve: jest.fn(async (token) =>
        token === TelegramAiPostingAutopilotChannelService
          ? channel
          : { retryDueDeliveries: async () => ({ delivered: 0, failed: 0 }) },
      ),
    };
    const service = new TelegramAiPostingAutopilotService(
      prisma as never,
      moduleRef as never,
      {} as never,
      { emitCombinedRunSummary: jest.fn(), emitRunFailure: jest.fn() } as never,
    );
    /** The real settings save the owner uses to toggle "stock only". */
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn(async () => [
        { configurationVersion: 1, ...row.configuration },
      ]),
      telegramAiPostingSettings: {
        upsert: jest.fn(async ({ update }) => {
          row.configuration = update.configuration;
          return row;
        }),
        updateMany: prisma.telegramAiPostingSettings.updateMany,
      },
    };
    const settings = new TelegramAiPostingService(
      {
        ...prisma,
        $transaction: (run: (client: typeof tx) => unknown) => run(tx),
      } as never,
      { resolveWorkspaceIdForUser: async () => 'ws' } as never,
      { replace: jest.fn() } as never,
    );
    const setStockOnly = (autopilotStockOnly: boolean) =>
      settings.save('owner', 'channel', {
        configuration: {
          historyMode: 'all',
          hashtags: 'disabled',
          imageMode: 'hybrid',
          autopilotStockTarget: 225,
          autopilotStockOnly,
        },
      });
    return { row, state, generator, batch, service, prisma, setStockOnly };
  }

  it('continues after "stock only" stopped the run, including a run made while it was still on', async () => {
    const { row, state, generator, batch, service, setStockOnly } = make();
    generator.generate.mockImplementationOnce(async (user, channel, count) => {
      await setStockOnly(true);
      return batch(user, channel, count);
    });
    await service.processDueBatch();
    expect(state.stock).toBe(155);
    // The stopped run stays due, so the scheduler runs it again and then waits a day.
    await service.processDueBatch();
    expect(+row.autopilotNextRunAt).toBeGreaterThan(Date.now() + 3_600_000);

    await setStockOnly(false);
    await service.processDueBatch();
    expect(state.stock).toBe(225);
    expect(
      generator.generate.mock.calls.every(([, , count]) => count <= 10),
    ).toBe(true);
    expect(row.autopilotLastSummary).toMatchObject({ topUpPending: false });
  });

  it('does not postpone the top-up when "stock only" is turned off during the paused run', async () => {
    const { row, state, service, prisma, setStockOnly } = make();
    await setStockOnly(true);
    row.autopilotLastSummary = { topUpPending: true };
    state.stock = 155;
    // Costs are the last read of a channel run, so this lands between the run and its release.
    prisma.$queryRaw.mockImplementationOnce(async () => {
      await setStockOnly(false);
      return [];
    });
    await service.processDueBatch();
    expect(state.stock).toBe(155);
    await service.processDueBatch();
    expect(state.stock).toBe(225);
  });

  it('continues after the process died between the first and the second batch', async () => {
    const { row, state, generator, batch, service } = make();
    let died!: () => void;
    const death = new Promise<void>((resolve) => {
      died = resolve;
    });
    generator.generate
      .mockImplementationOnce(batch)
      .mockImplementationOnce(() => {
        died();
        return new Promise<never>(() => undefined);
      });
    void service.processDueBatch();
    await death;
    expect(state.stock).toBe(155);

    row.autopilotLeaseExpiresAt = new Date(0);
    await service.processDueBatch();
    expect(state.stock).toBe(225);
  });
});

import { Prisma } from '@prisma/client';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramAiPostingAutopilotService } from './telegram-ai-posting-autopilot.service';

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
      !where.autopilotLeaseOwner ||
      where.autopilotLeaseOwner === row.autopilotLeaseOwner;
    const prisma = {
      telegramAiPostingSettings: {
        findMany: jest.fn(async () => [{ ...row }]),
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
      telegramAiPostingAutopilotStage: { create: jest.fn() },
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
    return { row, state, generator, batch, service };
  }

  it('continues after "stock only" stopped the run, including a run made while it was still on', async () => {
    const { row, state, generator, batch, service } = make();
    generator.generate.mockImplementationOnce(async (user, channel, count) => {
      row.configuration = {
        autopilotStockTarget: 225,
        autopilotStockOnly: true,
      };
      return batch(user, channel, count);
    });
    await service.processDueBatch();
    expect(state.stock).toBe(155);
    // The stopped run stays due, so the scheduler runs it again before the owner turns the setting off.
    await service.processDueBatch();
    expect(generator.generate).toHaveBeenCalledTimes(1);

    row.configuration = { autopilotStockTarget: 225 };
    row.autopilotNextRunAt = new Date(0);
    await service.processDueBatch();
    expect(state.stock).toBe(225);
    expect(
      generator.generate.mock.calls.every(([, , count]) => count <= 10),
    ).toBe(true);
    expect(row.autopilotLastSummary).toMatchObject({ topUpPending: false });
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

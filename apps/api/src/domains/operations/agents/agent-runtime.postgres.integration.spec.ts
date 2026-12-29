import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { randomUUID } from 'node:crypto';
import type { AgentRunContext } from './agent-registry';
import { AgentControlService } from './agent-control.service';
import { AgentRegistry } from './agent-registry';
import { AgentReportDelivery } from './agent-report-delivery.service';
import { AgentRunExecutor } from './agent-run-executor.service';
import { AgentRuntimeService } from './agent-runtime.service';

const url = process.env.AI_USAGE_TEST_DATABASE_URL;
jest.setTimeout(30_000);

(url ? describe : describe.skip)('agent runtime on PostgreSQL', () => {
  const prisma = testPrismaClient({
    adapter: new PrismaPg({ connectionString: url ?? 'postgresql://unused' }),
  });
  const id = randomUUID();
  const workspaceId = `agents-${id}`;
  const key = `probe-${id}`;
  const report = { summary: 'Готово', sections: [] };
  let quiet = false;
  let work: (context: AgentRunContext) => Promise<void>;
  const gateway = { execute: jest.fn() };
  const bot = {
    sendToWorkspace: jest.fn(),
    sendToWorkspaceAccount: jest.fn(),
  };
  const worker = {
    subjects: () => Promise.resolve([{ key: 'channel', title: 'Канал' }]),
    run: async (context: AgentRunContext) => {
      await work(context);
      return { title: 'Канал', report, quiet };
    },
  };
  const modules = {
    registerRequestByContextId: jest.fn(),
    resolve: (type: { name: string }) =>
      Promise.resolve(
        type.name === 'AiGateway'
          ? gateway
          : type.name === 'TelegramSystemBotNotificationsService'
            ? bot
            : worker,
      ),
  };
  class Worker {}
  const registry = new AgentRegistry();
  registry.register({
    key,
    name: 'Проба',
    description: '',
    category: 'AGENT_CONTENT',
    intervalMs: 7 * 86_400_000,
    worker: Worker as never,
  });
  const executor = new AgentRunExecutor(prisma as never, modules as never);
  const runtime = new AgentRuntimeService(
    prisma as never,
    registry,
    executor,
    new AgentReportDelivery(prisma as never, modules as never),
  );
  const control = new AgentControlService(prisma as never, registry, executor);
  const runs = () =>
    prisma.agentRun.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'asc' },
    });
  const makeDue = () =>
    prisma.agentState.updateMany({
      where: { workspaceId, agentKey: key },
      data: { nextRunAt: new Date(0) },
    });

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `${id}@agents.test`, passwordHash: 'x', name: 'Owner' },
    });
    await prisma.workspace.create({
      data: { id: workspaceId, name: 'Agents' },
    });
    await prisma.workspaceMember.create({
      data: { workspaceId, userId: user.id, role: 'owner' },
    });
  });
  beforeEach(async () => {
    await prisma.agentRun.deleteMany({ where: { workspaceId } });
    await prisma.agentState.deleteMany({ where: { workspaceId } });
    jest.clearAllMocks();
    bot.sendToWorkspace.mockResolvedValue({ status: 'SENT' });
    gateway.execute.mockResolvedValue({
      operation: { status: 'SUCCEEDED', actualCost: '0.01' },
      result: { reply: '{"ok":true}' },
    });
    quiet = false;
    work = () => Promise.resolve();
  });
  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.user.deleteMany({ where: { email: `${id}@agents.test` } });
    await prisma.$disconnect();
  });

  it('runs an enabled agent once, reports it and waits a week', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    work = async ({ ask }) => {
      await ask({ instructions: '', input: '', parse: (value) => value });
    };
    await runtime.processDue();
    await makeDue();
    await runtime.processDue();
    const done = await runs();
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ status: 'SUCCEEDED', trigger: 'SCHEDULE' });
    expect(done[0].cost.equals(new Prisma.Decimal('0.01'))).toBe(true);
    expect(bot.sendToWorkspace).toHaveBeenCalledTimes(1);
  });

  it('never runs an agent that is off, except for a preview without changes', async () => {
    await expect(control.requestRun(workspaceId, key, {})).rejects.toThrow(
      'AGENT_DISABLED',
    );
    await control.requestRun(workspaceId, key, { dryRun: true });
    await runtime.processDue();
    expect(await runs()).toMatchObject([
      { status: 'SUCCEEDED', dryRun: true, trigger: 'MANUAL' },
    ]);
    // A preview stays on the page.
    expect(bot.sendToWorkspace).not.toHaveBeenCalled();
  });

  it('lists only channels where the autopilot is on, of this workspace', async () => {
    const other = `${workspaceId}-other`;
    await prisma.workspace.create({ data: { id: other, name: 'Other' } });
    const channel = (title: string, workspace: string, enabled: boolean) =>
      prisma.telegramChannel.create({
        data: {
          workspaceId: workspace,
          title,
          aiPostingSettings: {
            create: {
              workspaceId: workspace,
              configuration: {},
              autopilotEnabled: enabled,
              autopilotLastStatus: 'FAILED',
              autopilotLeaseExpiresAt: new Date(0),
            },
          },
        },
      });
    try {
      const { id: channelId } = await channel('Включён', workspaceId, true);
      await channel('Выключен', workspaceId, false);
      await channel('Чужой', other, true);
      const { autopilots } = await control.overview(workspaceId, {
        canManage: true,
        isOwner: true,
      });
      expect(autopilots).toEqual([
        {
          channelId,
          title: 'Включён',
          running: false,
          failed: true,
          lastRunAt: null,
          nextRunAt: null,
        },
      ]);
    } finally {
      await prisma.workspace.delete({ where: { id: other } });
    }
  });

  it('stops every agent: no schedule, no request, and a run in progress writes nothing', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    const write = jest.fn();
    work = async ({ assertActive }) => {
      await control.setStopped(workspaceId, true, 'owner');
      await assertActive();
      write();
    };
    await runtime.processDue();
    expect(write).not.toHaveBeenCalled();
    expect(await runs()).toMatchObject([{ status: 'STOPPED' }]);
    await makeDue();
    await runtime.processDue();
    expect(await runs()).toHaveLength(1);
    await expect(
      control.requestRun(workspaceId, key, { dryRun: true }),
    ).rejects.toThrow('AGENTS_STOPPED');

    work = () => Promise.resolve();
    await control.setStopped(workspaceId, false, 'owner');
    await runtime.processDue();
    expect((await runs()).at(-1)).toMatchObject({ status: 'SUCCEEDED' });
  });

  it('does not run twice when two processes wake together or a run is requested twice', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    await Promise.all(
      Array.from({ length: 5 }, () => control.requestRun(workspaceId, key, {})),
    );
    expect(await runs()).toHaveLength(1);
    work = () => new Promise((resolve) => setTimeout(resolve, 200));
    await Promise.all([runtime.processDue(), runtime.processDue()]);
    expect(await runs()).toHaveLength(1);
  });

  it('retries a failure after six hours and tells the owner once, after the last retry', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    work = () => Promise.reject(new Error('raw text with details'));
    for (let attempt = 1; attempt <= 3; attempt++) {
      await makeDue();
      await runtime.processDue();
      expect(await runs()).toHaveLength(attempt);
      // Not due yet.
      await makeDue();
      await runtime.processDue();
      expect(await runs()).toHaveLength(attempt);
      expect(bot.sendToWorkspace).toHaveBeenCalledTimes(attempt === 3 ? 1 : 0);
      await prisma.$executeRaw`UPDATE "AgentRun" SET "createdAt" = "createdAt" - interval '7 hours' WHERE "workspaceId" = ${workspaceId}`;
    }
    expect((await runs())[0].errorCode).toBe('AGENT_RUN_FAILED');
    await makeDue();
    await runtime.processDue();
    expect(await runs()).toHaveLength(3);
  });

  it('makes «stop» wait for a write that has started, and refuses the next one', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    const order: string[] = [];
    let stopping: Promise<void> | undefined;
    work = async ({ assertActive }) => {
      await prisma.$transaction(async (tx) => {
        await assertActive(tx);
        stopping = control
          .setStopped(workspaceId, true, 'owner')
          .then(() => void order.push('stopped'));
        await new Promise((resolve) => setTimeout(resolve, 300));
        order.push('written');
      });
      await stopping;
      await prisma.$transaction((tx) => assertActive(tx));
      order.push('must not happen');
    };
    await runtime.processDue();
    expect(order).toEqual(['written', 'stopped']);
    expect(await runs()).toMatchObject([{ status: 'STOPPED' }]);
  });

  it('a run that lost its lease can neither write nor change its result, and keeps its cost', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    const write = jest.fn();
    work = async ({ ask, runId, assertActive }) => {
      await ask({ instructions: '', input: '', parse: (value) => value });
      await prisma.agentRun.update({
        where: { id: runId },
        data: { status: 'FAILED', errorCode: 'INTERRUPTED' },
      });
      await prisma.$transaction((tx) => assertActive(tx));
      write();
    };
    await runtime.processDue();
    expect(write).not.toHaveBeenCalled();
    const [run] = await runs();
    expect(run).toMatchObject({ status: 'FAILED', errorCode: 'INTERRUPTED' });
    expect(run.cost.toString()).toBe('0.01');
  });

  it('starts a run only for the holder of the lease', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    await control.requestRun(workspaceId, key, {});
    const [run] = await runs();
    await executor.execute(registry.find(key)!, run, 'not the holder');
    expect(await runs()).toMatchObject([{ status: 'QUEUED' }]);
  });

  it('leaves nothing queued when a request races with «stop»', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    await Promise.allSettled([
      ...Array.from({ length: 5 }, () =>
        control.requestRun(workspaceId, key, { dryRun: true }),
      ),
      control.setStopped(workspaceId, true, 'owner'),
    ]);
    expect((await runs()).filter((run) => run.status === 'QUEUED')).toEqual([]);
  });

  it('keeps a wake-up requested while a pass was going', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    work = async () => {
      await control.setEnabled(workspaceId, key, false, 'owner');
      await control.setEnabled(workspaceId, key, true, 'owner');
    };
    await runtime.processDue();
    const due = await runtime.nextDueAt();
    expect(due!.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('closes a dead run even when all agents were stopped meanwhile', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    await prisma.agentRun.create({
      data: {
        workspaceId,
        agentKey: key,
        subjectKey: 'channel',
        trigger: 'SCHEDULE',
        status: 'RUNNING',
      },
    });
    await control.setStopped(workspaceId, true, 'owner');
    await prisma.agentState.updateMany({
      where: { workspaceId, agentKey: key },
      data: { leaseOwner: 'dead', leaseExpiresAt: new Date(0) },
    });
    await runtime.processDue();
    expect(await runs()).toMatchObject([{ errorCode: 'INTERRUPTED' }]);
    expect(await runtime.nextDueAt()).toBeNull();
  });

  it('closes a run whose process died and frees the agent', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    await prisma.agentRun.create({
      data: {
        workspaceId,
        agentKey: key,
        subjectKey: 'channel',
        trigger: 'SCHEDULE',
        status: 'RUNNING',
      },
    });
    await prisma.agentState.updateMany({
      where: { workspaceId, agentKey: key },
      data: { leaseOwner: 'dead', leaseExpiresAt: new Date(0) },
    });
    await runtime.processDue();
    expect(await runs()).toMatchObject([
      { status: 'FAILED', errorCode: 'INTERRUPTED' },
    ]);
  });

  it('sends the report again only when Telegram refused it', async () => {
    await control.setEnabled(workspaceId, key, true, 'owner');
    bot.sendToWorkspace.mockRejectedValueOnce(new Error('socket hang up'));
    await runtime.processDue();
    await makeDue();
    await runtime.processDue();
    expect(bot.sendToWorkspace).toHaveBeenCalledTimes(1);
  });

  it('keeps a quiet run on the page without a message', async () => {
    quiet = true;
    await control.setEnabled(workspaceId, key, true, 'owner');
    await runtime.processDue();
    expect(await runs()).toMatchObject([{ status: 'SUCCEEDED' }]);
    expect(bot.sendToWorkspace).not.toHaveBeenCalled();
  });

  it('shows an agent with money in its reports only to the owner, and never writes to a group', async () => {
    const secret = `secret-${id}`;
    const definition = {
      ...registry.find(key)!,
      key: secret,
      ownerOnly: true,
    };
    registry.register(definition);
    const seen = async (isOwner: boolean) =>
      (
        await control.overview(workspaceId, { canManage: true, isOwner })
      ).agents.map((agent) => agent.key);
    expect(await seen(true)).toContain(secret);
    expect(await seen(false)).toEqual([key]);
    expect((await control.overview(workspaceId, { canManage: true, isOwner: false })).anyActive).toBe(false);
    expect(() =>
      control.assertVisible(secret, { canManage: true, isOwner: false }),
    ).toThrow('AGENT_NOT_FOUND');

    await prisma.workspace.update({
      where: { id: workspaceId },
      data: { autopilotNotificationDestination: 'TELEGRAM_GROUP' },
    });
    bot.sendToWorkspaceAccount.mockResolvedValue({ status: 'SENT' });
    await control.setEnabled(workspaceId, secret, true, 'owner');
    const masked = await control.overview(workspaceId, { canManage: true, isOwner: false });
    expect(masked.agents.map((agent) => agent.key)).toEqual([key]);
    expect(masked.anyActive).toBe(true);
    await runtime.processDue();
    expect(bot.sendToWorkspace).not.toHaveBeenCalled();
    expect(bot.sendToWorkspaceAccount).toHaveBeenCalledTimes(1);
  });
});

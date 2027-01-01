import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { AgentPlanDecision } from '@telegram-system/shared';
import { ForbiddenException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AgentControlService } from '../agents/agent-control.service';
import { AgentRegistry } from '../agents/agent-registry';
import type { PlanDraft } from '../agents/agent-plan.service';
import { LeadAgentPlanController } from './lead-agent-plan.controller';
import { LeadAgentPlanService } from './lead-agent-plan.service';

const url = process.env.AI_USAGE_TEST_DATABASE_URL;
jest.setTimeout(30_000);

const draft = (title: string, over: Partial<PlanDraft> = {}): PlanDraft => ({
  kind: 'DECISION',
  title,
  reason: 'Причина',
  evidence: ['Доход: 100'],
  command: null,
  ...over,
});
const command = {
  type: 'RUN' as const,
  agentKey: 'content',
  agentName: 'Агент публикаций',
  subjectKey: 'c1',
  subjectTitle: 'Канал',
};

(url ? describe : describe.skip)('lead agent plan on PostgreSQL', () => {
  const prisma = testPrismaClient({
    adapter: new PrismaPg({ connectionString: url ?? 'postgresql://unused' }),
  });
  const workspaceId = `plan-${randomUUID()}`;
  const other = `${workspaceId}-other`;
  const registry = new AgentRegistry();
  registry.register({
    key: 'content',
    name: 'Агент публикаций',
    description: '',
    category: 'AGENT_CONTENT',
    intervalMs: 1,
    worker: class {} as never,
  });
  const worker = {
    subjects: () => Promise.resolve([{ key: 'c1', title: '' }]),
  };
  const control = new AgentControlService(prisma as never, registry, {
    worker: () => Promise.resolve(worker),
  } as never);
  const plan = new LeadAgentPlanService(prisma as never, control);
  const enable = (enabled: boolean) =>
    prisma.agentState.upsert({
      where: { workspaceId_agentKey: { workspaceId, agentKey: 'content' } },
      create: { workspaceId, agentKey: 'content', enabled },
      update: { enabled },
    });
  const runs = () =>
    prisma.agentRun.findMany({
      where: { workspaceId },
      select: { subjectKey: true, status: true, dryRun: true },
    });
  const propose = (
    drafts: PlanDraft[],
    weekly = false,
    workspace = workspaceId,
  ) => prisma.$transaction((tx) => plan.propose(tx, workspace, drafts, weekly));
  const states = async () =>
    Object.fromEntries(
      (await plan.items(workspaceId)).map(({ title, status }) => [
        title,
        status,
      ]),
    );
  const decide = async (title: string, decision: AgentPlanDecision) => {
    const { id } = await prisma.agentPlanItem.findFirstOrThrow({
      where: { workspaceId, title },
    });
    return plan.decide(workspaceId, 'owner', id, decision);
  };

  beforeAll(() =>
    prisma.workspace.createMany({
      data: [workspaceId, other].map((id) => ({ id, name: 'Plan' })),
    }),
  );
  beforeEach(async () => {
    await prisma.agentPlanItem.deleteMany({ where: { workspaceId } });
    await prisma.agentRun.deleteMany({ where: { workspaceId } });
    await enable(true);
  });
  afterAll(async () => {
    await prisma.workspace.deleteMany({
      where: { id: { in: [workspaceId, other] } },
    });
    await prisma.$disconnect();
  });

  it('starts nothing until the owner agrees, and then only once', async () => {
    await propose([draft('Запуск', { command })]);
    expect(await runs()).toEqual([]);
    const clicks = await Promise.allSettled([
      decide('Запуск', 'ACCEPT'),
      decide('Запуск', 'ACCEPT'),
    ]);
    expect(clicks.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(await runs()).toEqual([
      { subjectKey: 'c1', status: 'QUEUED', dryRun: false },
    ]);
    expect(await states()).toEqual({ Запуск: 'DONE' });
  });

  it('keeps the offer when the agent is off or busy with a preview', async () => {
    await propose([draft('Запуск', { command })]);
    await enable(false);
    await expect(decide('Запуск', 'ACCEPT')).rejects.toThrow('AGENT_DISABLED');
    await enable(true);
    await control.requestRun(workspaceId, 'content', { dryRun: true });
    await expect(decide('Запуск', 'ACCEPT')).rejects.toThrow(
      'AGENT_ALREADY_RUNNING',
    );
    expect(await states()).toEqual({ Запуск: 'PROPOSED' });
    expect(await runs()).toHaveLength(1);
  });

  it('leaves neither a run nor a decision when saving fails halfway', async () => {
    await propose([draft('Запуск', { command })]);
    await expect(
      control.requestRun(workspaceId, 'content', {}, () =>
        Promise.reject(new Error('LOST')),
      ),
    ).rejects.toThrow('LOST');
    expect(await runs()).toEqual([]);
    expect(await states()).toEqual({ Запуск: 'PROPOSED' });
  });

  it('declining an offer starts nothing', async () => {
    await propose([draft('Запуск', { command })]);
    await decide('Запуск', 'REJECT');
    await expect(decide('Запуск', 'ACCEPT')).rejects.toThrow(
      'AGENT_PLAN_ITEM_DECIDED',
    );
    expect(await runs()).toEqual([]);
  });

  it('replaces unanswered lines with the new weekly plan and keeps decided ones', async () => {
    await propose([draft('Принято'), draft('Без ответа'), draft('Нет')]);
    await decide('Принято', 'ACCEPT');
    await decide('Нет', 'REJECT');
    await propose([draft('Тревога')]);
    expect(await states()).toMatchObject({ 'Без ответа': 'PROPOSED' });
    await propose([draft('Новое')], true);
    expect(await states()).toEqual({
      Принято: 'ACCEPTED',
      Нет: 'REJECTED',
      Новое: 'PROPOSED',
    });
    await decide('Принято', 'DONE');
    expect(await states()).toMatchObject({ Принято: 'DONE' });
  });

  it('adds the owner’s own line as agreed, but not twice', async () => {
    const line = { title: 'Поднять цену', reason: 'Спрос вырос' };
    const clicks = await Promise.allSettled([
      plan.add(workspaceId, 'owner', line),
      plan.add(workspaceId, 'owner', line),
    ]);
    expect(clicks.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(await plan.items(workspaceId)).toHaveLength(1);
    await expect(plan.add(workspaceId, 'owner', line)).rejects.toThrow(
      'AGENT_PLAN_ITEM_EXISTS',
    );
    await propose([], true);
    expect(await states()).toEqual({ 'Поднять цену': 'ACCEPTED' });
  });

  it('hides no open line and remembers every decision of a quarter', async () => {
    const day = (days: number) => new Date(Date.now() - days * 86_400_000);
    const rows = (
      count: number,
      status: string,
      createdAt: Date,
      decidedAt: Date,
    ) =>
      prisma.agentPlanItem.createMany({
        data: Array.from({ length: count }, (_, index) => ({
          workspaceId,
          agentKey: 'lead',
          kind: 'DECISION',
          title: `${status} ${index}`,
          reason: '',
          status,
          createdAt,
          decidedAt,
        })),
      });
    await rows(201, 'ACCEPTED', day(300), day(299));
    await rows(20, 'DONE', day(20), day(10));
    // An old suggestion declined only today comes first among the decisions.
    await rows(1, 'REJECTED', day(200), day(0));
    await rows(1, 'REPLACED', day(1), day(1));
    const items = await plan.items(workspaceId);
    const count = (state: string) =>
      items.filter(({ status }) => status === state).length;
    expect([count('ACCEPTED'), count('DONE')]).toEqual([201, 20]);
    expect(items[201].title).toBe('REJECTED 0');
    expect(items).toHaveLength(222);
    await prisma.agentPlanItem.updateMany({
      where: { workspaceId, status: 'DONE' },
      data: { decidedAt: day(91) },
    });
    expect(await plan.items(workspaceId)).toHaveLength(202);
  });

  it('does not see or change the plan of another workspace', async () => {
    await propose([draft('Чужое')], false, other);
    const [item] = await plan.items(other);
    expect(await plan.items(workspaceId)).toEqual([]);
    await expect(
      plan.decide(workspaceId, 'owner', item.id, 'ACCEPT'),
    ).rejects.toThrow('AGENT_PLAN_ITEM_NOT_FOUND');
  });
});

it('the plan is closed for everybody except the owner', async () => {
  const service = { items: jest.fn(), decide: jest.fn() };
  const controller = new LeadAgentPlanController(
    {
      require: () => Promise.resolve({ workspaceId: 'w', isOwner: false }),
    } as never,
    service as never,
  );
  const user = { sub: 'u' } as never;
  await expect(controller.list(user)).rejects.toThrow(ForbiddenException);
  await expect(
    controller.decide(user, 'i', { decision: 'ACCEPT' }),
  ).rejects.toThrow(ForbiddenException);
  expect(service.decide).not.toHaveBeenCalled();
});

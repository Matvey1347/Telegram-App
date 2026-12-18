import { AgentDecisionService } from './agent-decision.service';

function setup() {
  const prisma = {
    agentAutonomy: { findUnique: jest.fn(), upsert: jest.fn() },
    agentDecision: {
      create: jest.fn(({ data }: { data: object }) =>
        Promise.resolve({ id: 'd1', ...data }),
      ),
      findMany: jest.fn(),
    },
  };
  return { prisma, service: new AgentDecisionService(prisma as never) };
}

describe('AgentDecisionService', () => {
  it('defaults an unconfigured agent to L0', async () => {
    const { prisma, service } = setup();
    prisma.agentAutonomy.findUnique.mockResolvedValue(null);
    await expect(service.getLevel('w1', 'ads')).resolves.toBe('L0');
  });

  it('starts the content agent at L1 (advises) until the owner changes it', async () => {
    const { prisma, service } = setup();
    prisma.agentAutonomy.findUnique.mockResolvedValue(null);
    await expect(service.getLevel('w1', 'content')).resolves.toBe('L1');
    prisma.agentAutonomy.findUnique.mockResolvedValue({ level: 'L0' });
    await expect(service.getLevel('w1', 'content')).resolves.toBe('L0');
  });

  it('rejects an unknown level', async () => {
    const { service } = setup();
    await expect(
      service.setLevel('w1', 'ads', 'L9' as never, 'u1'),
    ).rejects.toThrow();
  });

  it('journals who, what, why, cost and the policy outcome', async () => {
    const { prisma, service } = setup();
    prisma.agentAutonomy.findUnique.mockResolvedValue({ level: 'L2' });
    const row = await service.record({
      workspaceId: 'w1',
      agentKey: 'ads',
      tool: 'schedulePost',
      reason: 'low reach',
      cost: 0.5,
      budgetLeft: 5,
      input: { postId: 'p' },
    });
    expect(row.action).toBe('AWAIT_CONFIRMATION');
    expect(prisma.agentDecision.create).toHaveBeenCalledWith({
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      data: expect.objectContaining({
        workspaceId: 'w1',
        agentKey: 'ads',
        tool: 'schedulePost',
        reason: 'low reach',
        autonomyLevel: 'L2',
        action: 'AWAIT_CONFIRMATION',
        status: 'PENDING',
      }),
    });
  });

  it('marks an executable decision as APPROVED and lists workspace-scoped', async () => {
    const { prisma, service } = setup();
    prisma.agentAutonomy.findUnique.mockResolvedValue({ level: 'L3' });
    const row = await service.record({
      workspaceId: 'w1',
      agentKey: 'ads',
      tool: 't',
      reason: 'r',
      cost: 1,
      budgetLeft: 5,
    });
    expect(row.status).toBe('APPROVED');
    await service.list('w1', { agentKey: 'ads', take: 500 });
    expect(prisma.agentDecision.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'w1', agentKey: 'ads' },
        take: 100,
      }),
    );
  });

  it('rejects a negative cost and an oversized reason', async () => {
    const { service } = setup();
    const base = { workspaceId: 'w1', agentKey: 'a', tool: 't', budgetLeft: 5 };
    await expect(
      service.record({ ...base, reason: 'r', cost: -1 }),
    ).rejects.toThrow();
    await expect(
      service.record({ ...base, reason: 'x'.repeat(1001), cost: 1 }),
    ).rejects.toThrow();
  });
});

describe('AgentDecisionService.complete', () => {
  it('stores the result and final status on the decision', async () => {
    const update = jest.fn().mockResolvedValue({});
    const service = new AgentDecisionService({
      agentDecision: { update },
    } as never);
    await service.complete('d1', 'DONE', { ok: true });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { status: 'DONE', result: { ok: true } },
    });
  });
});

describe('AgentDecisionService dangerous tools', () => {
  it('downgrades EXECUTE to AWAIT_CONFIRMATION when confirmation is required', async () => {
    const create = jest.fn().mockImplementation(({ data }) => data);
    const prisma = {
      agentAutonomy: {
        findUnique: jest.fn().mockResolvedValue({ level: 'L3' }),
      },
      agentDecision: { create },
    };
    const svc = new AgentDecisionService(prisma as never);
    const base = {
      workspaceId: 'w',
      agentKey: 'a',
      tool: 't',
      reason: 'r',
      cost: 1,
      budgetLeft: 10,
    };
    expect(await svc.record(base)).toMatchObject({ action: 'EXECUTE' });
    expect(
      await svc.record({ ...base, requireConfirmation: true }),
    ).toMatchObject({ action: 'AWAIT_CONFIRMATION', status: 'PENDING' });
  });
});

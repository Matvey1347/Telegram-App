import { AgentControlService } from './agent-control.service';

describe('agent overview for a manager', () => {
  const hidden = { key: 'private', ownerOnly: true };
  const viewer = { canManage: true, isOwner: false };
  const state = { findMany: jest.fn() };
  const run = { findMany: jest.fn() };
  const prisma = {
    agentState: state,
    agentRun: run,
    telegramAiPostingSettings: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const service = new AgentControlService(
    prisma as never,
    { all: () => [hidden] } as never,
    {} as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    state.findMany.mockResolvedValue([]);
    run.findMany.mockResolvedValue([]);
  });

  it('reveals only whether a hidden enabled agent can be stopped', async () => {
    state.findMany.mockResolvedValue([{ agentKey: 'private', enabled: true }]);
    const result = await service.overview('workspace', viewer);
    expect(result.agents).toEqual([]);
    expect(result.anyActive).toBe(true);
    expect(run.findMany).not.toHaveBeenCalled();
  });

  it('includes an active run even after its agent was switched off', async () => {
    run.findMany.mockResolvedValue([{ status: 'RUNNING' }]);
    const result = await service.overview('workspace', viewer);
    expect(result.anyActive).toBe(true);
    expect(run.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace', agentKey: 'private' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { status: true },
    });
  });
});

import { AgentToolRunner } from './agent-tool-runner';

function setup(action: string) {
  const decisions = {
    record: jest.fn().mockResolvedValue({ id: 'd1', action }),
    complete: jest.fn().mockResolvedValue({}),
  };
  const runner = new AgentToolRunner(decisions as never);
  const handler = jest.fn().mockResolvedValue({ ok: true });
  runner.register('schedulePost', handler);
  const base = {
    workspaceId: 'w1',
    agentKey: 'ads',
    tool: 'schedulePost',
    reason: 'low reach',
    cost: 1,
    budgetLeft: 5,
    input: { postId: 'p' },
  };
  return { decisions, runner, handler, base };
}

describe('AgentToolRunner', () => {
  it('executes the tool only when policy says EXECUTE and journals the result', async () => {
    const { decisions, runner, handler, base } = setup('EXECUTE');
    const out = await runner.run(base);
    expect(handler).toHaveBeenCalledWith(base.input, { workspaceId: 'w1' });
    expect(decisions.complete).toHaveBeenCalledWith('d1', 'DONE', { ok: true });
    expect(out).toMatchObject({ executed: true, decisionId: 'd1' });
  });

  it.each(['OBSERVE', 'ADVISE', 'AWAIT_CONFIRMATION'])(
    'does not run the tool for %s',
    async (action) => {
      const { decisions, runner, handler, base } = setup(action);
      const out = await runner.run(base);
      expect(handler).not.toHaveBeenCalled();
      expect(decisions.complete).not.toHaveBeenCalled();
      expect(out.executed).toBe(false);
    },
  );

  it('journals a failure and rethrows', async () => {
    const { decisions, runner, handler, base } = setup('EXECUTE');
    handler.mockRejectedValue(new Error('boom'));
    await expect(runner.run(base)).rejects.toThrow('boom');
    expect(decisions.complete).toHaveBeenCalledWith('d1', 'FAILED', {
      error: 'boom',
    });
  });

  it('rejects an unregistered tool before journaling', async () => {
    const { decisions, runner, base } = setup('EXECUTE');
    await expect(runner.run({ ...base, tool: 'nope' })).rejects.toThrow(
      'Unknown agent tool',
    );
    expect(decisions.record).not.toHaveBeenCalled();
  });
});

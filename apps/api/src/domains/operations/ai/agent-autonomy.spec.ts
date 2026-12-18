import { resolveAgentAction } from './agent-autonomy';

describe('agent autonomy policy', () => {
  it('L0 only observes and L1 only advises, whatever the cost', () => {
    expect(resolveAgentAction('L0', { cost: 0, budgetLeft: 100 })).toBe(
      'OBSERVE',
    );
    expect(resolveAgentAction('L1', { cost: 0, budgetLeft: 100 })).toBe(
      'ADVISE',
    );
  });
  it('L2 always waits for a human confirmation', () => {
    expect(resolveAgentAction('L2', { cost: 1, budgetLeft: 100 })).toBe(
      'AWAIT_CONFIRMATION',
    );
  });
  it('L3 executes only inside the budget, otherwise falls back to confirmation', () => {
    expect(resolveAgentAction('L3', { cost: 10, budgetLeft: 10 })).toBe(
      'EXECUTE',
    );
    expect(resolveAgentAction('L3', { cost: 10.01, budgetLeft: 10 })).toBe(
      'AWAIT_CONFIRMATION',
    );
    expect(resolveAgentAction('L3', { cost: 1, budgetLeft: null })).toBe(
      'AWAIT_CONFIRMATION',
    );
  });
});

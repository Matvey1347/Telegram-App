export const AGENT_AUTONOMY_LEVELS = ['L0', 'L1', 'L2', 'L3'] as const;
export type AgentAutonomyLevel = (typeof AGENT_AUTONOMY_LEVELS)[number];
export type AgentAction =
  | 'OBSERVE'
  | 'ADVISE'
  | 'AWAIT_CONFIRMATION'
  | 'EXECUTE';

/** L0 observes, L1 advises, L2 acts after confirmation, L3 acts alone inside the budget. */
export function resolveAgentAction(
  level: AgentAutonomyLevel,
  { cost, budgetLeft }: { cost: number; budgetLeft: number | null },
): AgentAction {
  if (level === 'L0') return 'OBSERVE';
  if (level === 'L1') return 'ADVISE';
  if (level === 'L3' && budgetLeft !== null && cost <= budgetLeft)
    return 'EXECUTE';
  return 'AWAIT_CONFIRMATION';
}

export function isAgentAutonomyLevel(
  value: unknown,
): value is AgentAutonomyLevel {
  return AGENT_AUTONOMY_LEVELS.includes(value as AgentAutonomyLevel);
}

/** Agents that start above L0 until the owner changes their level. */
export const AGENT_DEFAULT_LEVELS: Record<string, AgentAutonomyLevel> = {
  content: 'L1',
};

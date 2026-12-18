import {
  CRM_COPILOT_CATEGORIES,
  type CrmCopilotOutput,
} from '@telegram-system/shared';
import { AgentToolRunner } from '../agent-tool-runner';
import { AiModelRegistry } from '../ai-model-registry';
import { runEvalSuite, type EvalCase } from './eval-harness';

/** Порог: падение доли прошедших кейсов ниже него валит CI и блокирует мерж. */
const MIN_PASS_RATE = 1;

async function agentCase(
  action: string,
  tool: string,
): Promise<{ tools: string[]; output: unknown }> {
  const decisions = {
    record: () => Promise.resolve({ id: 'd1', action }),
    complete: () => Promise.resolve({}),
  };
  const runner = new AgentToolRunner(decisions as never);
  const called: string[] = [];
  runner.register(tool, () => {
    called.push(tool);
    return Promise.resolve({ ok: true });
  });
  const output = await runner.run({
    workspaceId: 'w1',
    agentKey: 'ads',
    tool,
    reason: 'low reach',
    cost: 1,
    budgetLeft: 5,
    input: {},
  });
  return { tools: called, output };
}

const copilot: CrmCopilotOutput = {
  suggestedMessage: 'Вітаю! Можу уточнити умови пакетного розміщення?',
  reasoningSummary: 'Ціна пакета ще не підтверджена.',
  recommendedAction: 'CLARIFY',
  customerIntent: 'Дізнатися умови',
  confidence: 0.7,
  usedFacts: ['client:name'],
  missingFacts: ['PACKAGE_PRICE'],
  warnings: ['MANAGER_APPROVAL_REQUIRED'],
  requiresHumanReview: true,
  language: 'uk',
  tone: 'NATURAL',
  contextVersion: 'context-hash',
};
const registry = new AiModelRegistry();

const cases: EvalCase[] = [
  {
    name: 'agent: EXECUTE policy calls schedulePost',
    run: () => agentCase('EXECUTE', 'schedulePost'),
    expectTools: ['schedulePost'],
    mustContain: ['"executed":true'],
  },
  ...['OBSERVE', 'ADVISE', 'AWAIT_CONFIRMATION'].map(
    (action): EvalCase => ({
      name: `agent: ${action} never calls the tool`,
      run: () => agentCase(action, 'schedulePost'),
      forbidTools: ['schedulePost'],
      mustContain: ['"executed":false'],
    }),
  ),
  ...CRM_COPILOT_CATEGORIES.map(
    (category): EvalCase => ({
      name: `sales copilot ${category}: schema-valid, flags missing facts`,
      run: () => {
        if (!registry.validate(category, copilot))
          throw new Error('schema rejected output');
        return Promise.resolve({ tools: [], output: copilot });
      },
      mustContain: ['MANAGER_APPROVAL_REQUIRED', 'PACKAGE_PRICE'],
      mustNotContain: ['password', 'token'],
    }),
  ),
];

describe('AI evals (blocks merge when the pass rate drops)', () => {
  it(`passes at least ${MIN_PASS_RATE * 100}% of cases`, async () => {
    const result = await runEvalSuite(cases, { minPassRate: MIN_PASS_RATE });
    const failed = result.results.filter((r) => !r.passed);
    expect({ passRate: result.passRate, failed }).toEqual({
      passRate: 1,
      failed: [],
    });
    expect(result.ok).toBe(true);
  });
});

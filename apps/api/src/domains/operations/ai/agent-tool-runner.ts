import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AgentDecisionService,
  type AgentDecisionInput,
} from './agent-decision.service';

export type AgentToolHandler = (
  input: Prisma.InputJsonValue | undefined,
  ctx: { workspaceId: string },
) => Promise<Prisma.InputJsonValue>;

export type AgentToolRisk = 'safe' | 'dangerous';

/** Agents call the same domain services as people: tools are thin registered handlers. */
@Injectable()
export class AgentToolRunner {
  private readonly tools = new Map<
    string,
    { handler: AgentToolHandler; risk: AgentToolRisk }
  >();
  private readonly grants = new Map<string, Set<string>>();

  constructor(private readonly decisions: AgentDecisionService) {}

  /** Risk defaults to dangerous (money, client messages, deletion, publication): a human confirms it. */
  register(
    tool: string,
    handler: AgentToolHandler,
    opts: { risk?: AgentToolRisk } = {},
  ) {
    this.tools.set(tool, { handler, risk: opts.risk ?? 'dangerous' });
  }

  /** Least privilege: an agent may call only the tools granted to it. */
  grant(agentKey: string, tools: string[]) {
    this.grants.set(agentKey, new Set(tools));
  }

  async run(input: AgentDecisionInput) {
    const entry = this.tools.get(input.tool);
    if (!entry) throw new BadRequestException('Unknown agent tool');
    if (!this.grants.get(input.agentKey)?.has(input.tool))
      throw new ForbiddenException('Tool is not granted to this agent');
    const { handler, risk } = entry;
    const decision = await this.decisions.record({
      ...input,
      requireConfirmation: risk === 'dangerous',
    });
    if (decision.action !== 'EXECUTE')
      return {
        executed: false,
        decisionId: decision.id,
        action: decision.action,
      };
    let result: Prisma.InputJsonValue;
    try {
      result = await handler(input.input, { workspaceId: input.workspaceId });
    } catch (error) {
      await this.decisions.complete(decision.id, 'FAILED', {
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    await this.decisions.complete(decision.id, 'DONE', result);
    return { executed: true, decisionId: decision.id, result };
  }
}

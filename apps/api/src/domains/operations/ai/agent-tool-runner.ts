import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AgentDecisionService,
  type AgentDecisionInput,
} from './agent-decision.service';

export type AgentToolHandler = (
  input: Prisma.InputJsonValue | undefined,
  ctx: { workspaceId: string },
) => Promise<Prisma.InputJsonValue>;

/** Agents call the same domain services as people: tools are thin registered handlers. */
@Injectable()
export class AgentToolRunner {
  private readonly tools = new Map<string, AgentToolHandler>();

  constructor(private readonly decisions: AgentDecisionService) {}

  register(tool: string, handler: AgentToolHandler) {
    this.tools.set(tool, handler);
  }

  async run(input: AgentDecisionInput) {
    const handler = this.tools.get(input.tool);
    if (!handler) throw new BadRequestException('Unknown agent tool');
    const decision = await this.decisions.record(input);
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

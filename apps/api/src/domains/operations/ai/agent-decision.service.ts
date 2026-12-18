import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  AGENT_DEFAULT_LEVELS,
  type AgentAutonomyLevel,
  isAgentAutonomyLevel,
  resolveAgentAction,
} from './agent-autonomy';

export interface AgentDecisionInput {
  workspaceId: string;
  agentKey: string;
  tool: string;
  reason: string;
  cost: number;
  budgetLeft: number | null;
  input?: Prisma.InputJsonValue;
  aiOperationId?: string;
  /** Dangerous tool: never auto-executes, even at L3 inside the budget. */
  requireConfirmation?: boolean;
}

const MAX_LIST = 100;
const MAX_REASON = 1000;

/** Append-only journal of agent decisions; level is per workspace and agent, default L0. */
@Injectable()
export class AgentDecisionService {
  constructor(private readonly prisma: PrismaService) {}

  async getLevel(
    workspaceId: string,
    agentKey: string,
  ): Promise<AgentAutonomyLevel> {
    const row = await this.prisma.agentAutonomy.findUnique({
      where: { workspaceId_agentKey: { workspaceId, agentKey } },
    });
    return isAgentAutonomyLevel(row?.level)
      ? row.level
      : (AGENT_DEFAULT_LEVELS[agentKey] ?? 'L0');
  }

  async setLevel(
    workspaceId: string,
    agentKey: string,
    level: AgentAutonomyLevel,
    actorUserId: string,
  ) {
    if (!isAgentAutonomyLevel(level))
      throw new BadRequestException('Unknown autonomy level');
    return this.prisma.agentAutonomy.upsert({
      where: { workspaceId_agentKey: { workspaceId, agentKey } },
      create: { workspaceId, agentKey, level, updatedByUserId: actorUserId },
      update: { level, updatedByUserId: actorUserId },
    });
  }

  async record(input: AgentDecisionInput) {
    if (!Number.isFinite(input.cost) || input.cost < 0)
      throw new BadRequestException('Cost must be a non-negative number');
    if (input.reason.length > MAX_REASON)
      throw new BadRequestException('Reason is too long');
    const level = await this.getLevel(input.workspaceId, input.agentKey);
    let action = resolveAgentAction(level, input);
    if (input.requireConfirmation && action === 'EXECUTE')
      action = 'AWAIT_CONFIRMATION';
    return this.prisma.agentDecision.create({
      data: {
        workspaceId: input.workspaceId,
        agentKey: input.agentKey,
        tool: input.tool,
        reason: input.reason,
        input: input.input,
        autonomyLevel: level,
        action,
        status: action === 'EXECUTE' ? 'APPROVED' : 'PENDING',
        cost: input.cost,
        aiOperationId: input.aiOperationId,
      },
    });
  }

  complete(
    id: string,
    status: 'DONE' | 'FAILED',
    result: Prisma.InputJsonValue,
  ) {
    return this.prisma.agentDecision.update({
      where: { id },
      data: { status, result },
    });
  }

  list(workspaceId: string, opts: { agentKey?: string; take?: number } = {}) {
    return this.prisma.agentDecision.findMany({
      where: { workspaceId, ...(opts.agentKey && { agentKey: opts.agentKey }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(opts.take ?? 50, MAX_LIST),
    });
  }
}

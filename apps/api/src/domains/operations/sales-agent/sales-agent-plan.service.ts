import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentControlService } from '../agents/agent-control.service';
import { AgentPlanService, type PlanDraft } from '../agents/agent-plan.service';

export const SALES_AGENT = 'sales';

@Injectable()
export class SalesAgentPlanService extends AgentPlanService {
  protected readonly agentKey = SALES_AGENT;

  constructor(prisma: PrismaService, control: AgentControlService) {
    super(prisma, control);
  }

  /**
   * A daily run keeps the lines that are still true, so the owner's open page stays
   * valid, and closes unanswered ones whose trouble has ended.
   */
  async refresh(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    drafts: PlanDraft[],
  ) {
    const waiting = await tx.agentPlanItem.findMany({
      where: { workspaceId, agentKey: this.agentKey, status: 'PROPOSED' },
      select: { id: true, title: true, reason: true },
    });
    const same = (
      a: { title: string; reason: string },
      b: { title: string; reason: string },
    ) => a.title === b.title && a.reason === b.reason;
    const ended = waiting.filter(
      (item) => !drafts.some((draft) => same(draft, item)),
    );
    if (ended.length)
      await tx.agentPlanItem.updateMany({
        where: { id: { in: ended.map(({ id }) => id) }, status: 'PROPOSED' },
        data: { status: 'REPLACED' },
      });
    await this.propose(
      tx,
      workspaceId,
      drafts.filter((draft) => !waiting.some((item) => same(draft, item))),
      false,
    );
  }
}

import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AgentPlanItem, Prisma } from '@prisma/client';
import type {
  AgentPlanDecision,
  AgentPlanItemView,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentControlService } from '../agents/agent-control.service';
import {
  DECIDABLE,
  DECISION_MEMORY_MS,
  type PlanDraft,
} from './lead-agent-plan';
import { LEAD_AGENT } from './lead-agent-snapshot';

/** The plan of the lead agent: it suggests, the owner decides, and only then something starts. */
@Injectable()
export class LeadAgentPlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly control: AgentControlService,
  ) {}

  /** Everything still open, whatever its age, and the decisions of the last quarter. */
  async items(workspaceId: string): Promise<AgentPlanItemView[]> {
    const scope = { workspaceId, agentKey: LEAD_AGENT };
    // Only the owner's clicks add to these rows, so a hidden limit would only lose work.
    const [open, decided] = await Promise.all([
      this.prisma.agentPlanItem.findMany({
        where: { ...scope, status: { in: ['PROPOSED', 'ACCEPTED'] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
      this.prisma.agentPlanItem.findMany({
        where: {
          ...scope,
          status: { in: ['REJECTED', 'DONE'] },
          decidedAt: { gte: new Date(Date.now() - DECISION_MEMORY_MS) },
        },
        orderBy: [{ decidedAt: 'desc' }, { id: 'asc' }],
      }),
    ]);
    return [...open, ...decided].map(view);
  }

  /** A weekly plan takes the place of suggestions nobody has answered. */
  async propose(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    drafts: PlanDraft[],
    weekly: boolean,
  ) {
    const scope = { workspaceId, agentKey: LEAD_AGENT };
    if (weekly)
      await tx.agentPlanItem.updateMany({
        where: { ...scope, status: 'PROPOSED' },
        data: { status: 'REPLACED' },
      });
    if (drafts.length)
      await tx.agentPlanItem.createMany({
        data: drafts.map(({ command, ...draft }) => ({
          ...scope,
          ...draft,
          command: command ?? undefined,
        })),
      });
  }

  /** The owner's own line or a new wording from the chat: it is agreed from the start. */
  async add(
    workspaceId: string,
    userId: string,
    line: { title: string; reason: string },
  ) {
    const scope = { workspaceId, agentKey: LEAD_AGENT };
    await this.prisma.$transaction(async (tx) => {
      // Two clicks on one offer must not write the line twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`agent-plan:${workspaceId}`}, 0))`;
      const same = await tx.agentPlanItem.count({
        where: {
          ...scope,
          title: line.title,
          status: { in: ['PROPOSED', 'ACCEPTED'] },
        },
      });
      if (same) throw new ConflictException('AGENT_PLAN_ITEM_EXISTS');
      await tx.agentPlanItem.create({
        data: {
          ...scope,
          ...line,
          kind: 'DECISION',
          status: 'ACCEPTED',
          decidedAt: new Date(),
          decidedByUserId: userId,
        },
      });
    });
  }

  async decide(
    workspaceId: string,
    userId: string,
    id: string,
    decision: AgentPlanDecision,
  ) {
    const where = { id, workspaceId, agentKey: LEAD_AGENT };
    const item = await this.prisma.agentPlanItem.findFirst({ where });
    if (!item) throw new NotFoundException('AGENT_PLAN_ITEM_NOT_FOUND');
    const command = item.command as AgentPlanItemView['command'];
    const starts = decision === 'ACCEPT' && command;
    const status = starts
      ? 'DONE'
      : { ACCEPT: 'ACCEPTED', REJECT: 'REJECTED', DONE: 'DONE' }[decision];
    const claim = async (tx: Prisma.TransactionClient) => {
      const claimed = await tx.agentPlanItem.updateMany({
        where: { ...where, status: { in: DECIDABLE[decision] } },
        data: { status, decidedAt: new Date(), decidedByUserId: userId },
      });
      if (!claimed.count)
        throw new ConflictException('AGENT_PLAN_ITEM_DECIDED');
    };
    if (!starts) return claim(this.prisma);
    // One transaction: a decision without a run or a run without a decision cannot stay.
    await this.control.requestRun(
      workspaceId,
      command.agentKey,
      { subjectKey: command.subjectKey ?? undefined },
      async (tx, queued) => {
        await claim(tx);
        // The channel is busy, perhaps only with a preview: the offer keeps waiting.
        if (!queued) throw new ConflictException('AGENT_ALREADY_RUNNING');
      },
    );
  }
}

const view = (row: AgentPlanItem): AgentPlanItemView => ({
  id: row.id,
  kind: row.kind as AgentPlanItemView['kind'],
  title: row.title,
  reason: row.reason,
  evidence: Array.isArray(row.evidence)
    ? row.evidence.filter((item): item is string => typeof item === 'string')
    : [],
  command: row.command as AgentPlanItemView['command'],
  status: row.status as AgentPlanItemView['status'],
  createdAt: row.createdAt.toISOString(),
  decidedAt: row.decidedAt?.toISOString() ?? null,
});

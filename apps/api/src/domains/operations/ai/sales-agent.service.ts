import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentDecisionService } from './agent-decision.service';
import { computeChannelAdLoad, type ChannelAdLoad } from './sales-agent-load';

export const SALES_AGENT_KEY = 'sales';
const DEFAULT_DAYS = 14;
const DEFAULT_MAX_PER_DAY = 1;
const DAY_MS = 86_400_000;

/**
 * Sales agent: L0–L2 only. Load is computed by code; the journal entry is
 * advice (L1) or a request for owner confirmation (L2), never an action.
 */
@Injectable()
export class SalesAgentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decisions: AgentDecisionService,
  ) {}

  async reviewChannelLoad(
    workspaceId: string,
    opts: { now?: Date; days?: number; maxPerDay?: number } = {},
  ): Promise<{ overloaded: ChannelAdLoad[] }> {
    const from = opts.now ?? new Date();
    const to = new Date(from.getTime() + (opts.days ?? DEFAULT_DAYS) * DAY_MS);
    const maxPerDay = opts.maxPerDay ?? DEFAULT_MAX_PER_DAY;
    const rows = await this.prisma.telegramAdSalePlacement.findMany({
      where: {
        workspaceId,
        scheduledAt: { gte: from, lt: to },
        status: { in: ['RESERVED', 'SCHEDULED', 'PUBLISHED'] },
      },
      select: { telegramChannelId: true, scheduledAt: true, status: true },
    });
    const overloaded = computeChannelAdLoad(
      rows.map((r) => ({
        channelId: r.telegramChannelId,
        scheduledAt: r.scheduledAt,
        status: r.status,
      })),
      { from, to, maxPerDay },
    ).filter((c) => c.overloaded);
    for (const c of overloaded) {
      await this.decisions.record({
        workspaceId,
        agentKey: SALES_AGENT_KEY,
        tool: 'proposeChannelRelief',
        reason: `Channel has ${c.count} ads in ${opts.days ?? DEFAULT_DAYS} days (${c.perDay}/day, limit ${maxPerDay})`,
        cost: 0,
        budgetLeft: null,
        input: { ...c, from: from.toISOString(), to: to.toISOString() },
      });
    }
    return { overloaded };
  }
}

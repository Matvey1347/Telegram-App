import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AgentRunContext, AgentWorker } from '../agents/agent-registry';
import { SalesAgentDataService } from './sales-agent-data.service';
import { SalesAgentPlanService } from './sales-agent-plan.service';
import { salesDrafts, salesReport } from './sales-agent-report';

/** Looks at ads and payments every day. Its only writes are its own plan and report. */
@Injectable()
export class SalesAgentWorker implements AgentWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: SalesAgentDataService,
    private readonly plan: SalesAgentPlanService,
  ) {}

  subjects() {
    return Promise.resolve([{ key: '', title: 'Весь сервис' }]);
  }

  async run(context: AgentRunContext) {
    const { workspaceId, now, trigger, dryRun } = context;
    const [snapshot, plan] = await Promise.all([
      this.data.snapshot(workspaceId, now),
      this.plan.items(workspaceId),
    ]);
    const decided = (title: string) =>
      plan.some((item) => item.title === title && item.status !== 'PROPOSED');
    const drafts = salesDrafts(snapshot).filter(({ title }) => !decided(title));
    const fresh = drafts.some(
      ({ title }) => !plan.some((item) => item.title === title),
    );
    const result = salesReport(
      snapshot,
      drafts,
      trigger !== 'MANUAL' && !fresh,
    );
    if (!dryRun)
      await this.prisma.$transaction(async (tx) => {
        await context.assertActive(tx);
        await this.plan.refresh(tx, workspaceId, drafts);
        await context.complete(tx, result);
      });
    return result;
  }
}

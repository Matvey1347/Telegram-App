import { Injectable, Logger } from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { AiGateway } from '../ai/ai-gateway';
import {
  AgentStoppedError,
  type AgentAsk,
  type AgentDefinition,
  type AgentRunResult,
  type AgentRunTrigger,
  type AgentWorker,
} from './agent-registry';
import { parseAgentReply } from './agent-reply';
import { AGENT_MAX_FAILURES, failuresInRow } from './agent-schedule';
import { assertAgentEnabled } from './agent-queue';

type QueuedRun = {
  id: string;
  workspaceId: string;
  agentKey: string;
  subjectKey: string;
  trigger: string;
  dryRun: boolean;
};

/** Runs one queued run from start to finish and always leaves it in a final state. */
@Injectable()
export class AgentRunExecutor {
  private readonly logger = new Logger(AgentRunExecutor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Domain services read the workspace from the request, so a background run brings its own. */
  async worker(definition: AgentDefinition, workspaceId: string) {
    const contextId = this.context(workspaceId);
    return this.moduleRef.resolve<AgentWorker>(definition.worker, contextId, {
      strict: false,
    });
  }

  /**
   * Inside a transaction the locks make «остановить» wait for this write, so nothing
   * changes after it returns. A run that lost its lease is no longer RUNNING.
   */
  async assertActive(run: QueuedRun, tx?: Prisma.TransactionClient) {
    if (tx)
      await tx.$queryRaw`SELECT id FROM "AgentState"
        WHERE "workspaceId" = ${run.workspaceId} AND "agentKey" = ${run.agentKey} FOR SHARE`;
    const client = tx ?? this.prisma;
    const [current] = tx
      ? await tx.$queryRaw<{ status: string }[]>`
          SELECT status FROM "AgentRun" WHERE id = ${run.id} FOR SHARE`
      : await client.agentRun.findMany({
          where: { id: run.id },
          select: { status: true },
        });
    if (current?.status !== 'RUNNING') throw new AgentStoppedError('RUN');
    await assertAgentEnabled(client, run, run.dryRun);
  }

  async execute(
    definition: AgentDefinition,
    run: QueuedRun,
    leaseOwner: string,
  ) {
    // Only the holder of the lease may start a run, even after a long pause.
    const claimed = await this.prisma.$executeRaw`
      UPDATE "AgentRun" SET status = 'RUNNING', "startedAt" = ${new Date()}
      WHERE id = ${run.id} AND status = 'QUEUED' AND EXISTS (
        SELECT 1 FROM "AgentState" WHERE "workspaceId" = ${run.workspaceId}
          AND "agentKey" = ${run.agentKey} AND "leaseOwner" = ${leaseOwner} FOR SHARE)`;
    if (!claimed) return;
    try {
      await this.assertActive(run);
      const userId = await this.ownerId(run.workspaceId);
      const contextId = this.context(run.workspaceId);
      const [worker, gateway] = await Promise.all([
        this.moduleRef.resolve<AgentWorker>(definition.worker, contextId, {
          strict: false,
        }),
        this.moduleRef.resolve(AiGateway, contextId, { strict: false }),
      ]);
      const ask: AgentAsk = async ({ instructions, input, parse }) => {
        for (let attempt = 1; ; attempt++) {
          await this.assertActive(run);
          const response = await gateway.execute({
            userId,
            workspaceId: run.workspaceId,
            category: definition.category,
            operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
            mode: run.trigger === 'MANUAL' ? 'MANUAL' : 'AUTOMATIC',
            input,
            instructions,
            businessObjectId: run.subjectKey || run.id,
          });
          // Written at once: a crash later must not hide money already spent.
          await this.prisma.agentRun.update({
            where: { id: run.id },
            data: { cost: { increment: response.operation.actualCost ?? 0 } },
          });
          try {
            if (response.operation.status !== 'SUCCEEDED')
              throw new Error('AGENT_AI_FAILED');
            return parse(parseAgentReply(response.result));
          } catch (error) {
            if (attempt >= 2) throw error;
          }
        }
      };
      const result = await worker.run({
        workspaceId: run.workspaceId,
        userId,
        runId: run.id,
        subjectKey: run.subjectKey,
        trigger: run.trigger as AgentRunTrigger,
        dryRun: run.dryRun,
        now: new Date(),
        ask,
        assertActive: (tx) => this.assertActive(run, tx),
        complete: async (tx, done) => {
          const saved = await this.finish(run.id, success(run, done), tx);
          if (!saved.count) throw new AgentStoppedError('RUN');
        },
      });
      // Does nothing when the worker has already completed the run itself.
      await this.finish(run.id, success(run, result));
    } catch (error) {
      const stopped = error instanceof AgentStoppedError;
      const errorCode = agentErrorCode(error);
      if (!stopped)
        this.logger.warn(`Agent ${run.agentKey} run ${run.id}: ${errorCode}`);
      await this.finish(run.id, {
        status: stopped ? 'STOPPED' : 'FAILED',
        errorCode,
        // The owner hears about a failure once, when the retries are over.
        ...(stopped || run.dryRun || !(await this.lastRetryFailed(run))
          ? { reportedAt: new Date() }
          : {}),
      });
    }
  }

  private context(workspaceId: string) {
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      { headers: { 'x-workspace-id': workspaceId } },
      contextId,
    );
    return contextId;
  }

  private finish(
    id: string,
    data: Prisma.AgentRunUpdateManyMutationInput,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    return tx.agentRun.updateMany({
      where: { id, status: 'RUNNING' },
      data: { ...data, completedAt: new Date() },
    });
  }

  private async lastRetryFailed(run: QueuedRun) {
    const previous = await this.prisma.agentRun.findMany({
      where: {
        workspaceId: run.workspaceId,
        agentKey: run.agentKey,
        subjectKey: run.subjectKey,
        dryRun: false,
        id: { not: run.id },
        completedAt: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      take: AGENT_MAX_FAILURES,
      select: { subjectKey: true, status: true, createdAt: true },
    });
    return failuresInRow(previous) === AGENT_MAX_FAILURES - 1;
  }

  private async ownerId(workspaceId: string) {
    const owner = await this.prisma.workspaceMember.findFirst({
      where: {
        workspaceId,
        OR: [{ role: 'owner' }, { roleDefinition: { systemKey: 'OWNER' } }],
      },
      orderBy: { id: 'asc' },
      select: { userId: true },
    });
    if (!owner) throw new Error('AGENT_WORKSPACE_OWNER_REQUIRED');
    return owner.userId;
  }
}

const success = (run: QueuedRun, { title, report, quiet }: AgentRunResult) => ({
  status: 'SUCCEEDED',
  title: title.slice(0, 200),
  report,
  // A preview is only shown on the page.
  ...(run.dryRun || quiet ? { reportedAt: new Date() } : {}),
});

/** Codes go to the page and the log; raw messages may carry private data. */
export function agentErrorCode(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  return /^[A-Z][A-Z0-9_]{2,119}$/.test(message) ? message : 'AGENT_RUN_FAILED';
}

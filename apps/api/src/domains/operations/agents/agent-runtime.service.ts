import { forwardRef, Inject, Injectable } from '@nestjs/common';
import type { AgentRun } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { enqueueAgentRuns } from './agent-queue';
import {
  AgentRegistry,
  AgentStoppedError,
  type AgentDefinition,
} from './agent-registry';
import { AgentReportDelivery } from './agent-report-delivery.service';
import { AgentRunExecutor } from './agent-run-executor.service';
import {
  AGENT_DISCOVERY_MS,
  AGENT_LEASE_MS,
  ALL_AGENTS,
  subjectDueAt,
} from './agent-schedule';

const MAX_RUNS_PER_TICK = 20;
const TICK_BUDGET_MS = 10 * 60_000;

/** Due-driven schedule: one agent of one workspace works in one place at a time. */
@Injectable()
export class AgentRuntimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AgentRegistry,
    private readonly executor: AgentRunExecutor,
    // The bot module reaches the scheduler, and the scheduler imports this file.
    @Inject(forwardRef(() => AgentReportDelivery))
    private readonly delivery: AgentReportDelivery,
  ) {}

  async nextDueAt(): Promise<Date | null> {
    const now = new Date();
    const [free, leased] = await Promise.all([
      this.prisma.agentState.findFirst({
        where: { nextRunAt: { not: null }, ...unleased(now) },
        orderBy: { nextRunAt: 'asc' },
        select: { nextRunAt: true },
      }),
      this.prisma.agentState.findFirst({
        // Also after a stop: a run whose process died must still be closed.
        where: { leaseExpiresAt: { not: null } },
        orderBy: { leaseExpiresAt: 'asc' },
        select: { leaseExpiresAt: true },
      }),
    ]);
    const times = [free?.nextRunAt, leased?.leaseExpiresAt].filter(
      (value): value is Date => value instanceof Date,
    );
    return times.sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  }

  async processDue() {
    const now = new Date();
    const due = await this.prisma.agentState.findMany({
      where: {
        OR: [
          { nextRunAt: { lte: now }, leaseExpiresAt: null },
          // A finished pass clears its lease, so an expired one means a crash.
          { leaseExpiresAt: { lte: now } },
        ],
      },
      orderBy: { nextRunAt: 'asc' },
      take: 5,
      select: { id: true, workspaceId: true, agentKey: true },
    });
    let runs = 0;
    for (const state of due) {
      const definition = this.registry.find(state.agentKey);
      if (definition) runs += await this.processAgent(state, definition);
      else
        await this.prisma.agentState.update({
          where: { id: state.id },
          data: { nextRunAt: null, leaseExpiresAt: null },
        });
    }
    return { agents: due.length, runs };
  }

  private async processAgent(
    state: { id: string; workspaceId: string; agentKey: string },
    definition: AgentDefinition,
  ) {
    const owner = randomUUID();
    const startedAt = Date.now();
    const claim = await this.prisma.agentState.updateMany({
      where: { id: state.id, ...unleased(new Date()) },
      data: { leaseOwner: owner, leaseExpiresAt: leaseEnd() },
    });
    if (!claim.count) return 0;
    const before = await this.prisma.agentState.findUniqueOrThrow({
      where: { id: state.id },
      select: { nextRunAt: true },
    });
    let runs = 0;
    let nextRunAt: Date | null = new Date(Date.now() + AGENT_DISCOVERY_MS);
    try {
      const scope = {
        workspaceId: state.workspaceId,
        agentKey: state.agentKey,
      };
      // The lease is ours, so a run that is still marked as going lost its process.
      await this.prisma.agentRun.updateMany({
        where: { ...scope, status: 'RUNNING' },
        data: {
          status: 'FAILED',
          errorCode: 'INTERRUPTED',
          completedAt: new Date(),
          reportedAt: new Date(),
        },
      });
      const worker = await this.executor.worker(definition, state.workspaceId);
      for (;;) {
        const { run, dueAt } = await this.next(scope, definition, () =>
          worker.subjects(state.workspaceId),
        );
        nextRunAt = dueAt;
        if (
          !run ||
          runs >= MAX_RUNS_PER_TICK ||
          Date.now() - startedAt > TICK_BUDGET_MS
        )
          break;
        const renewed = await this.prisma.agentState.updateMany({
          where: { id: state.id, leaseOwner: owner },
          data: { leaseExpiresAt: leaseEnd() },
        });
        if (!renewed.count) return runs;
        await this.executor.execute(definition, run, owner);
        runs++;
      }
      await this.delivery.deliver(definition, state.workspaceId);
    } finally {
      await this.prisma.agentState.updateMany({
        where: { id: state.id, leaseOwner: owner, nextRunAt: before.nextRunAt },
        data: { nextRunAt },
      });
      // A time set meanwhile (switched on, resumed, requested) is newer and stays.
      await this.prisma.agentState.updateMany({
        where: { id: state.id, leaseOwner: owner },
        data: { leaseOwner: null, leaseExpiresAt: null },
      });
      // A run requested while this pass was finishing must not wait for the schedule.
      const queued = await this.prisma.agentRun.count({
        where: {
          workspaceId: state.workspaceId,
          agentKey: state.agentKey,
          status: 'QUEUED',
        },
      });
      if (queued)
        await this.prisma.agentState.updateMany({
          where: { id: state.id },
          data: { nextRunAt: new Date() },
        });
    }
    return runs;
  }

  /** A requested run goes first, then the subject that has been due the longest. */
  private async next(
    scope: { workspaceId: string; agentKey: string },
    definition: AgentDefinition,
    listSubjects: () => Promise<{ key: string }[]>,
  ): Promise<{ run: AgentRun | null; dueAt: Date | null }> {
    const now = new Date();
    const queued = await this.prisma.agentRun.findFirst({
      where: { ...scope, status: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
    });
    if (queued) return { run: queued, dueAt: now };
    const states = await this.prisma.agentState.findMany({
      where: {
        workspaceId: scope.workspaceId,
        agentKey: { in: [ALL_AGENTS, scope.agentKey] },
      },
      select: { agentKey: true, enabled: true },
    });
    const enabled = (key: string) =>
      states.find((state) => state.agentKey === key)?.enabled;
    if (enabled(ALL_AGENTS) === false || !enabled(scope.agentKey))
      return { run: null, dueAt: null };
    const subjects = await listSubjects();
    const past = await this.prisma.agentRun.findMany({
      where: {
        ...scope,
        dryRun: false,
        createdAt: { gte: new Date(now.getTime() - 2 * definition.intervalMs) },
      },
      orderBy: { createdAt: 'desc' },
      select: { subjectKey: true, status: true, createdAt: true },
      take: 2000,
    });
    const due = subjects
      .map(({ key }) => ({
        key,
        at: subjectDueAt(
          past.filter((run) => run.subjectKey === key),
          definition.intervalMs,
          now,
        ),
      }))
      .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
    const discovery = new Date(now.getTime() + AGENT_DISCOVERY_MS);
    if (!due || due.at > now)
      return {
        run: null,
        dueAt: due && due.at < discovery ? due.at : discovery,
      };
    await enqueueAgentRuns(this.prisma, scope, [due.key], {
      trigger: 'SCHEDULE',
      dryRun: false,
    }).catch((error: unknown) => {
      // Switched off between the two reads: the next look finds nothing to do.
      if (!(error instanceof AgentStoppedError)) throw error;
    });
    return this.next(scope, definition, listSubjects);
  }
}

const leaseEnd = () => new Date(Date.now() + AGENT_LEASE_MS);
const unleased = (now: Date) => ({
  OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
});

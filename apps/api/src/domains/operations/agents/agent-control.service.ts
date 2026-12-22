import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AgentRun } from '@prisma/client';
import type {
  AgentChangeView,
  AgentReport,
  AgentRunView,
  AgentsOverview,
} from '@telegram-system/shared';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { AgentRegistry } from './agent-registry';
import { AgentRunExecutor } from './agent-run-executor.service';
import { AGENT_TASK_KEY, ALL_AGENTS } from './agent-schedule';

/** What people and the lead agent may do with agents. Callers check the permission. */
@Injectable()
export class AgentControlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AgentRegistry,
    private readonly executor: AgentRunExecutor,
  ) {}

  async overview(
    workspaceId: string,
    canManage: boolean,
  ): Promise<AgentsOverview> {
    const now = new Date();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()));
    const states = await this.prisma.agentState.findMany({
      where: { workspaceId },
    });
    const agents = await Promise.all(
      this.registry.all().map(async (definition) => {
        const scope = { workspaceId, agentKey: definition.key };
        const [worker, runs, changes, cost] = await Promise.all([
          this.executor.worker(definition, workspaceId),
          this.prisma.agentRun.findMany({
            where: scope,
            orderBy: { createdAt: 'desc' },
            take: 20,
          }),
          this.prisma.agentChange.findMany({
            where: scope,
            orderBy: { createdAt: 'desc' },
            take: 50,
          }),
          this.prisma.agentRun.aggregate({
            where: { ...scope, createdAt: { gte: month } },
            _sum: { cost: true },
          }),
        ]);
        const subjects = await worker.subjects(workspaceId);
        const titles = new Map(subjects.map(({ key, title }) => [key, title]));
        const state = states.find((row) => row.agentKey === definition.key);
        return {
          key: definition.key,
          name: definition.name,
          description: definition.description,
          enabled: state?.enabled ?? false,
          running: runs.some(
            ({ status }) => status === 'RUNNING' || status === 'QUEUED',
          ),
          nextRunAt: state?.enabled
            ? (state.nextRunAt?.toISOString() ?? null)
            : null,
          monthCost: cost._sum.cost?.toString() ?? '0',
          subjects,
          runs: runs.map(runView),
          changes: changes.map(
            (row): AgentChangeView => ({
              id: row.id,
              runId: row.runId,
              agentKey: row.agentKey,
              subjectKey: row.subjectKey,
              subjectTitle: titles.get(row.subjectKey) ?? '',
              kind: row.kind,
              title: row.title,
              reason: row.reason,
              evidence: Array.isArray(row.evidence)
                ? row.evidence.filter((v): v is string => typeof v === 'string')
                : [],
              before: row.before as AgentChangeView['before'],
              after: row.after as AgentChangeView['after'],
              status: row.status as AgentChangeView['status'],
              outcome: row.outcome,
              createdAt: row.createdAt.toISOString(),
              decidedAt: row.decidedAt?.toISOString() ?? null,
            }),
          ),
        };
      }),
    );
    return { canManage, stopped: isStopped(states), agents };
  }

  async setEnabled(
    workspaceId: string,
    agentKey: string,
    enabled: boolean,
    userId: string,
  ) {
    this.definition(agentKey);
    const data = {
      enabled,
      nextRunAt: enabled ? new Date() : null,
      updatedByUserId: userId,
    };
    await this.prisma.agentState.upsert({
      where: { workspaceId_agentKey: { workspaceId, agentKey } },
      create: { workspaceId, agentKey, ...data },
      update: data,
    });
    if (!enabled) await this.cancelQueued(workspaceId, agentKey);
    notifyScheduledTaskDueWorkChanged(AGENT_TASK_KEY);
  }

  /** Stopping also ends the run that is going now: it checks this before every write. */
  async setStopped(workspaceId: string, stopped: boolean, userId: string) {
    const data = { enabled: !stopped, updatedByUserId: userId };
    await this.prisma.agentState.upsert({
      where: { workspaceId_agentKey: { workspaceId, agentKey: ALL_AGENTS } },
      create: { workspaceId, agentKey: ALL_AGENTS, ...data },
      update: data,
    });
    if (stopped) await this.cancelQueued(workspaceId);
    await this.prisma.agentState.updateMany({
      where: { workspaceId, agentKey: { not: ALL_AGENTS }, enabled: true },
      data: { nextRunAt: stopped ? null : new Date() },
    });
    notifyScheduledTaskDueWorkChanged(AGENT_TASK_KEY);
  }

  async requestRun(
    workspaceId: string,
    agentKey: string,
    input: { subjectKey?: string; dryRun?: boolean },
  ) {
    const definition = this.definition(agentKey);
    const dryRun = input.dryRun ?? false;
    const states = await this.prisma.agentState.findMany({
      where: { workspaceId, agentKey: { in: [ALL_AGENTS, agentKey] } },
    });
    if (isStopped(states)) throw new ConflictException('AGENTS_STOPPED');
    if (!dryRun && !states.find((row) => row.agentKey === agentKey)?.enabled)
      throw new ConflictException('AGENT_DISABLED');
    const worker = await this.executor.worker(definition, workspaceId);
    const subjects = (await worker.subjects(workspaceId)).filter(
      ({ key }) => input.subjectKey === undefined || key === input.subjectKey,
    );
    if (!subjects.length)
      throw new NotFoundException('AGENT_SUBJECT_NOT_FOUND');
    const waiting = await this.prisma.agentRun.findMany({
      where: { workspaceId, agentKey, status: { in: ['QUEUED', 'RUNNING'] } },
      select: { subjectKey: true },
    });
    const free = subjects.filter(
      ({ key }) => !waiting.some(({ subjectKey }) => subjectKey === key),
    );
    if (free.length)
      await this.prisma.agentRun.createMany({
        data: free.map(({ key }) => ({
          workspaceId,
          agentKey,
          subjectKey: key,
          trigger: 'MANUAL',
          dryRun,
          status: 'QUEUED',
        })),
      });
    await this.prisma.agentState.upsert({
      where: { workspaceId_agentKey: { workspaceId, agentKey } },
      create: { workspaceId, agentKey, nextRunAt: new Date() },
      update: { nextRunAt: new Date() },
    });
    notifyScheduledTaskDueWorkChanged(AGENT_TASK_KEY);
    return { queued: free.length };
  }

  async revert(workspaceId: string, changeId: string, userId: string) {
    const change = await this.prisma.agentChange.findFirst({
      where: { id: changeId, workspaceId },
      select: { agentKey: true, status: true },
    });
    if (!change) throw new NotFoundException('AGENT_CHANGE_NOT_FOUND');
    if (change.status === 'REVERTED')
      throw new ConflictException('AGENT_CHANGE_ALREADY_REVERTED');
    const worker = await this.executor.worker(
      this.definition(change.agentKey),
      workspaceId,
    );
    if (!worker.revert)
      throw new ConflictException('AGENT_CHANGE_NOT_REVERTIBLE');
    await worker.revert({ workspaceId, changeId, userId });
  }

  private definition(key: string) {
    const definition = this.registry.find(key);
    if (!definition) throw new NotFoundException('AGENT_NOT_FOUND');
    return definition;
  }

  private cancelQueued(workspaceId: string, agentKey?: string) {
    return this.prisma.agentRun.updateMany({
      where: { workspaceId, agentKey, status: 'QUEUED' },
      data: {
        status: 'STOPPED',
        errorCode: 'AGENT_STOPPED',
        completedAt: new Date(),
        reportedAt: new Date(),
      },
    });
  }
}

const isStopped = (states: { agentKey: string; enabled: boolean }[]) =>
  states.some((row) => row.agentKey === ALL_AGENTS && !row.enabled);

function runView(run: AgentRun): AgentRunView {
  return {
    id: run.id,
    agentKey: run.agentKey,
    subjectKey: run.subjectKey,
    trigger: run.trigger as AgentRunView['trigger'],
    dryRun: run.dryRun,
    status: run.status as AgentRunView['status'],
    errorCode: run.errorCode,
    title: run.title,
    report: run.report as AgentReport | null,
    cost: run.cost.toString(),
    createdAt: run.createdAt.toISOString(),
    completedAt: run.completedAt?.toISOString() ?? null,
  };
}

import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AgentRun, Prisma } from '@prisma/client';
import type {
  AgentChangeView,
  AgentReport,
  AgentRunView,
  AgentsOverview,
  AutopilotView,
} from '@telegram-system/shared';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { enqueueAgentRuns } from './agent-queue';
import {
  type AgentDefinition,
  AgentRegistry,
  AgentStoppedError,
} from './agent-registry';
import { agentReportGroup, chooseAgentReportGroup } from './agent-report-group';
import { AgentRunExecutor } from './agent-run-executor.service';
import { AGENT_TASK_KEY, ALL_AGENTS } from './agent-schedule';

export type AgentViewer = { canManage: boolean; isOwner: boolean };
const visible = ({ ownerOnly }: AgentDefinition, { isOwner }: AgentViewer) =>
  isOwner || !ownerOnly;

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
    viewer: AgentViewer,
  ): Promise<AgentsOverview> {
    const now = new Date();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()));
    const [states, autopilots, reportGroup] = await Promise.all([
      this.prisma.agentState.findMany({ where: { workspaceId } }),
      this.autopilots(workspaceId, now),
      viewer.isOwner ? agentReportGroup(this.prisma, workspaceId) : null,
    ]);
    const agents = await Promise.all(
      this.registry
        .all()
        .filter((definition) => visible(definition, viewer))
        .map(async (definition) => {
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
          const titles = new Map(
            subjects.map(({ key, title }) => [key, title]),
          );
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
                  ? row.evidence.filter(
                      (v): v is string => typeof v === 'string',
                    )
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
    const stopped = isStopped(states);
    const definitions = this.registry.all();
    const registered = new Set(definitions.map(({ key }) => key));
    const enabled = states.some(
      (row) => row.enabled && registered.has(row.agentKey),
    );
    const visibleRunning = agents.some((agent) => agent.running);
    // Visible runs are already loaded above. Read at most 20 status-only rows per hidden agent,
    // using the same index and history limit; do no extra work for viewers or enabled agents.
    const hidden =
      viewer.canManage && !stopped && !enabled && !visibleRunning
        ? definitions.filter((definition) => !visible(definition, viewer))
        : [];
    const hiddenRuns = await Promise.all(
      hidden.map(({ key }) =>
        this.prisma.agentRun.findMany({
          where: { workspaceId, agentKey: key },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { status: true },
        }),
      ),
    );
    const running =
      visibleRunning ||
      hiddenRuns.some((runs) =>
        runs.some(({ status }) => status === 'QUEUED' || status === 'RUNNING'),
      );
    return {
      canManage: viewer.canManage,
      stopped,
      anyActive: viewer.canManage && (enabled || running),
      agents,
      autopilots,
      ...(reportGroup && { reportGroup }),
    };
  }

  chooseReportGroup(workspaceId: string, chatId: string | null) {
    return chooseAgentReportGroup(this.prisma, workspaceId, chatId);
  }

  private async autopilots(
    workspaceId: string,
    now: Date,
  ): Promise<AutopilotView[]> {
    const rows = await this.prisma.telegramAiPostingSettings.findMany({
      where: {
        workspaceId,
        autopilotEnabled: true,
        telegramChannel: { isActive: true },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        telegramChannelId: true,
        autopilotLeaseExpiresAt: true,
        autopilotLastStatus: true,
        autopilotLastRunAt: true,
        autopilotNextRunAt: true,
        telegramChannel: { select: { title: true } },
      },
    });
    return rows.map((row) => ({
      channelId: row.telegramChannelId,
      title: row.telegramChannel.title,
      running: (row.autopilotLeaseExpiresAt ?? now) > now,
      failed: row.autopilotLastStatus === 'FAILED',
      lastRunAt: row.autopilotLastRunAt?.toISOString() ?? null,
      nextRunAt: row.autopilotNextRunAt?.toISOString() ?? null,
    }));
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
    // Touching every agent row waits for writes and requests that began before the stop.
    await this.prisma.agentState.updateMany({
      where: {
        workspaceId,
        agentKey: { not: ALL_AGENTS },
        ...(stopped ? {} : { enabled: true }),
      },
      data: { nextRunAt: stopped ? null : new Date() },
    });
    if (stopped) await this.cancelQueued(workspaceId);
    notifyScheduledTaskDueWorkChanged(AGENT_TASK_KEY);
  }

  async requestRun(
    workspaceId: string,
    agentKey: string,
    input: { subjectKey?: string; dryRun?: boolean },
    alongside?: (tx: Prisma.TransactionClient, queued: number) => Promise<void>,
  ) {
    const definition = this.definition(agentKey);
    const dryRun = input.dryRun ?? false;
    const scope = { workspaceId, agentKey };
    const worker = await this.executor.worker(definition, workspaceId);
    const subjects = (await worker.subjects(workspaceId)).filter(
      ({ key }) => input.subjectKey === undefined || key === input.subjectKey,
    );
    if (!subjects.length)
      throw new NotFoundException('AGENT_SUBJECT_NOT_FOUND');
    const queued = await enqueueAgentRuns(
      this.prisma,
      scope,
      subjects.map(({ key }) => key),
      { trigger: 'MANUAL', dryRun },
      async (tx, count) => {
        await alongside?.(tx, count);
        await tx.agentState.update({
          where: { workspaceId_agentKey: scope },
          data: { nextRunAt: new Date() },
        });
      },
    ).catch((error: unknown) => {
      if (error instanceof AgentStoppedError)
        throw new ConflictException(
          error.scope === 'ALL' ? 'AGENTS_STOPPED' : 'AGENT_DISABLED',
        );
      throw error;
    });
    notifyScheduledTaskDueWorkChanged(AGENT_TASK_KEY);
    return { queued };
  }

  async revert(
    workspaceId: string,
    changeId: string,
    userId: string,
    viewer: AgentViewer,
  ) {
    const change = await this.prisma.agentChange.findFirst({
      where: { id: changeId, workspaceId },
      select: { agentKey: true, status: true },
    });
    if (!change) throw new NotFoundException('AGENT_CHANGE_NOT_FOUND');
    this.assertVisible(change.agentKey, viewer);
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

  /** An agent the person may not see does not exist for them. */
  assertVisible(agentKey: string, viewer: AgentViewer) {
    if (!visible(this.definition(agentKey), viewer))
      throw new NotFoundException('AGENT_NOT_FOUND');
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

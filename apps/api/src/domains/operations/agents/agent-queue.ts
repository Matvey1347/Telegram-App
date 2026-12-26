import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { AgentStoppedError } from './agent-registry';
import { ALL_AGENTS } from './agent-schedule';

type Scope = { workspaceId: string; agentKey: string };

/** Adds runs for subjects that have none waiting or going. The state row serialises requests. */
export async function enqueueAgentRuns(
  prisma: PrismaService,
  scope: Scope,
  subjectKeys: string[],
  run: { trigger: 'SCHEDULE' | 'MANUAL' | 'ALARM'; dryRun: boolean },
  /** Written together with the runs: either both stay or none. */
  alongside?: (tx: Prisma.TransactionClient, queued: number) => Promise<void>,
) {
  await prisma.agentState.upsert({
    where: { workspaceId_agentKey: scope },
    create: scope,
    update: {},
  });
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "AgentState"
      WHERE "workspaceId" = ${scope.workspaceId} AND "agentKey" = ${scope.agentKey} FOR UPDATE`;
    await assertAgentEnabled(tx, scope, run.dryRun);
    const waiting = await tx.agentRun.findMany({
      where: { ...scope, status: { in: ['QUEUED', 'RUNNING'] } },
      select: { subjectKey: true },
    });
    const free = subjectKeys.filter(
      (key) => !waiting.some(({ subjectKey }) => subjectKey === key),
    );
    if (free.length)
      await tx.agentRun.createMany({
        data: free.map((subjectKey) => ({
          ...scope,
          ...run,
          subjectKey,
          status: 'QUEUED',
        })),
      });
    await alongside?.(tx, free.length);
    return free.length;
  });
}

export async function assertAgentEnabled(
  client: Prisma.TransactionClient,
  scope: Scope,
  dryRun: boolean,
) {
  const states = await client.agentState.findMany({
    where: {
      workspaceId: scope.workspaceId,
      agentKey: { in: [ALL_AGENTS, scope.agentKey] },
    },
    select: { agentKey: true, enabled: true },
  });
  const enabled = (key: string) =>
    states.find((state) => state.agentKey === key)?.enabled;
  if (enabled(ALL_AGENTS) === false) throw new AgentStoppedError('ALL');
  // A run without changes is a preview, so it also works for an agent that is off.
  if (!dryRun && !enabled(scope.agentKey)) throw new AgentStoppedError('ONE');
}

import { extractInternalPostLinkIds } from '@api/telegram/shared/imports/internal-post-links';
import type { PrismaService } from '../../../prisma/prisma.service';

export type Dependant = {
  id: string;
  title: string;
  text: string | null;
  scheduledAt: Date | null;
  scheduleTargetAt: Date | null;
  scheduleIntentTimes: Date[];
};

/** One workspace-scoped read for the whole user action. */
export async function loadBatchDependants(
  prisma: PrismaService,
  workspaceId: string,
  ids: string[],
) {
  const rows = await prisma.telegramManagedPost.findMany({
    where: {
      workspaceId,
      status: 'SCHEDULED',
      OR: ids.map((id) => ({ text: { contains: `tg-post:${id}` } })),
    },
    select: {
      id: true,
      title: true,
      text: true,
      scheduledAt: true,
      scheduleTargetAt: true,
      scheduleIntentTimes: true,
    },
  });
  const selected = new Set(ids);
  const links = new Map<string, Dependant[]>();
  for (const row of rows)
    for (const target of extractInternalPostLinkIds(row.text ?? '')) {
      if (target === row.id || !selected.has(target)) continue;
      links.set(target, [...(links.get(target) ?? []), row]);
    }
  return links;
}

/** Process selected dependants first; a failed action remains a blocker. */
export function orderByDependants(
  ids: string[],
  links: Map<string, Dependant[]>,
) {
  const selected = new Set(ids);
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: string[] = [];
  const visit = (id: string) => {
    if (visited.has(id) || visiting.has(id)) return;
    visiting.add(id);
    for (const dependant of links.get(id) ?? [])
      if (selected.has(dependant.id)) visit(dependant.id);
    visiting.delete(id);
    visited.add(id);
    ordered.push(id);
  };
  for (const id of ids) visit(id);
  return ordered;
}

export function remainingDependants(
  id: string,
  links: Map<string, Dependant[]>,
  completed: Set<string>,
) {
  return (links.get(id) ?? []).filter((row) => !completed.has(row.id));
}

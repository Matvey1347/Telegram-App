import type {
  TelegramUnifiedImportManifest,
  TelegramUnifiedImportProgressItem,
  TelegramUnifiedImportSectionResult,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramContentHypothesesService } from './telegram-content-hypotheses.service';
import type { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';
import type { TelegramManagedPostHistoryService } from './telegram-managed-post-history.service';
import type { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import type { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import type { TelegramPostGroupsService } from './telegram-post-groups.service';
import { isScheduledAsAsked } from './telegram-post-schedule-batch-job';
import { telegramPostsBadRequest } from './telegram-posts.errors';
import { resolveUnifiedImportHypothesisIconId } from './telegram-unified-import-icon';
import {
  reportUnifiedImportOperation,
  TelegramUnifiedImportProgressReporter,
  type TelegramUnifiedImportProgressCallback,
} from './telegram-unified-import-progress';

type Section = TelegramUnifiedImportProgressItem['section'];
type Results = Record<
  TelegramUnifiedImportSectionResult['key'],
  TelegramUnifiedImportSectionResult
>;
type Count = 'created' | 'updated' | 'deleted' | 'scheduled' | 'unscheduled';

export type UnifiedImportServices = {
  prisma: PrismaService;
  groups: TelegramPostGroupsService;
  commands: TelegramManagedPostCommandService;
  history: TelegramManagedPostHistoryService;
  moves: TelegramManagedPostMoveService;
  publication: TelegramManagedPostPublicationService;
  hypotheses: TelegramContentHypothesesService;
};

export type UnifiedImportHooks = {
  onProgress?: TelegramUnifiedImportProgressCallback;
  signal?: AbortSignal;
  /** Runs before a row that is not done yet. Its error ends the import. */
  beforeRow?: () => Promise<void>;
  afterRow?: (row: {
    key: string;
    section: Section;
    label: string;
    error?: unknown;
  }) => Promise<void>;
  /** ID of what a CREATE row makes: a repeat then finds it, not a copy. */
  identity?: (key: string) => string;
  /** An earlier run ended without a word about its last row. */
  resumed?: boolean;
};

const dependencyFailed = (message: string) =>
  telegramPostsBadRequest('TELEGRAM_POST_IMPORT_DEPENDENCY_FAILED', message);

/**
 * Carries out the rows of a checked manifest in the order of their links.
 * A row that succeeded is marked `imported` in the manifest itself, together
 * with the ID it got, and is skipped by the next run.
 */
export async function applyUnifiedImportRows(
  services: UnifiedImportServices,
  scope: { userId: string; channelId: string; workspaceId: string },
  manifest: TelegramUnifiedImportManifest,
  hooks: UnifiedImportHooks = {},
): Promise<TelegramUnifiedImportSectionResult[]> {
  const { prisma, groups, commands, history, moves, publication, hypotheses } =
    services;
  const { userId, channelId, workspaceId } = scope;
  const result = (key: keyof Results): TelegramUnifiedImportSectionResult => ({
    key,
    created: 0,
    updated: 0,
    deleted: 0,
    scheduled: 0,
    unscheduled: 0,
    failed: [],
  });
  const results: Results = {
    groups: result('groups'),
    hypotheses: result('hypotheses'),
    posts: result('posts'),
    schedule: result('schedule'),
  };
  const progress = new TelegramUnifiedImportProgressReporter(
    manifest,
    hooks.onProgress,
    hooks.signal,
  );
  const refs = new Map<string, string>();
  const resolveRef = (ref: string, entity: 'Group' | 'Hypothesis') => {
    const id = refs.get(ref);
    if (!id)
      throw dependencyFailed(
        `${entity} dependency ${ref} did not produce an id`,
      );
    return id;
  };

  const step = async (
    row: { imported?: boolean },
    about: {
      section: Section;
      counted: keyof Results;
      key: string;
      ref: string;
      label: string;
      action: NonNullable<TelegramUnifiedImportProgressItem['action']>;
    },
    work: () => Promise<Count>,
  ) => {
    const { section, key, ref, label, action, counted } = about;
    const tell = (status: 'success' | 'failed' | 'skipped', error?: string) =>
      reportUnifiedImportOperation(
        progress,
        section,
        action,
        ref,
        label,
        status,
        error,
      );
    if (row.imported) return tell('skipped');
    await hooks.beforeRow?.();
    let failure: { error: unknown; message: string } | null = null;
    try {
      results[counted][await work()]++;
      row.imported = true;
    } catch (error) {
      row.imported = false;
      const message = error instanceof Error ? error.message : 'Import failed';
      failure = { error, message };
      results[counted].failed.push({ ref, error: message });
    }
    await hooks.afterRow?.({ key, section, label, error: failure?.error });
    if (failure) tell('failed', failure.message);
    else tell('success');
  };
  /** After a restart an entity that is gone has been deleted by us. */
  const remove = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      const gone = (error as { getStatus?: () => number }).getStatus?.() === 404;
      if (!hooks.resumed || !gone) throw error;
    }
    return 'deleted' as const;
  };
  const entity = (
    section: 'groups' | 'hypotheses' | 'posts',
    row: { ref: string; action: 'CREATE' | 'UPDATE' | 'ARCHIVE' | 'DELETE' },
    label: string,
  ) => ({
    section,
    counted: section,
    key: `${section}:${row.ref}`,
    ref: row.ref,
    label,
    action: row.action,
  });
  /** What a row made or changed is what the rows after it link to. */
  const link = (row: { ref: string; id?: string }) => {
    if (row.id) refs.set(row.ref, row.id);
  };

  progress.phase('groups', 'started');
  for (const row of manifest.groups ?? []) {
    const about = entity('groups', row, row.title ?? row.id ?? row.ref);
    if (row.imported) link(row);
    await step(row, about, async () => {
      if (row.action === 'DELETE')
        return remove(() => groups.deletePostGroup(userId, row.id!));
      if (row.action === 'UPDATE') {
        await groups.updatePostGroup(userId, row.id!, {
          title: row.title,
          icon: row.icon,
        });
        link(row);
        return 'updated';
      }
      const id = hooks.identity?.(about.key);
      const value = await groups.createPostGroup(
        userId,
        { telegramChannelId: channelId, title: row.title!, icon: row.icon },
        ...(id ? [id] : []),
      );
      row.id = String(value.id);
      link(row);
      return 'created';
    });
  }
  progress.phase('groups', 'completed');

  progress.phase('hypotheses', 'started');
  for (const row of manifest.hypotheses ?? []) {
    const label = row.value?.name ?? row.id ?? row.ref;
    const about = entity('hypotheses', row, label);
    if (row.imported) link(row);
    await step(row, about, async () => {
      if (row.action === 'DELETE')
        return remove(() => hypotheses.remove(userId, channelId, row.id!));
      if (row.action === 'CREATE') {
        const iconId = await resolveUnifiedImportHypothesisIconId(
          prisma,
          workspaceId,
          userId,
          row.icon,
          undefined,
          row.value!.name,
        );
        const id = hooks.identity?.(about.key);
        const value = await hypotheses.create(
          userId,
          channelId,
          { ...row.value!, iconId },
          ...(id ? [id] : []),
        );
        row.id = String(value.id);
        link(row);
        return 'created';
      }
      const archived =
        row.action === 'ARCHIVE' && !row.value?.name
          ? await prisma.telegramContentHypothesis.findUniqueOrThrow({
              where: { id: row.id! },
              select: {
                name: true,
                description: true,
                iconId: true,
                conclusion: true,
              },
            })
          : null;
      const merged = {
        ...archived,
        ...row.value!,
        name: row.value?.name ?? archived!.name,
      };
      const iconId = await resolveUnifiedImportHypothesisIconId(
        prisma,
        workspaceId,
        userId,
        row.icon,
        merged.iconId,
        merged.name,
      );
      await hypotheses.update(userId, channelId, row.id!, {
        ...merged,
        iconId,
        status: row.action === 'ARCHIVE' ? 'ARCHIVED' : row.value?.status,
      });
      link(row);
      return 'updated';
    });
  }
  progress.phase('hypotheses', 'completed');

  progress.phase('posts', 'started');
  for (const row of manifest.posts ?? []) {
    const about = entity('posts', row, row.title ?? row.id ?? row.ref);
    if (row.imported) link(row);
    await step(row, about, async () => {
      if (row.action === 'DELETE')
        return remove(() => moves.deleteManagedPost(userId, channelId, row.id!));
      // Resolved first: a missing one must not leave a post behind.
      const hypothesisIds = row.hypothesisRefs?.map((ref) =>
        resolveRef(ref, 'Hypothesis'),
      );
      const setHypotheses = () =>
        hypotheses.setPostHypotheses(userId, channelId, row.id!, {
          hypothesisIds: hypothesisIds!,
        });
      const values = {
        icon: row.icon,
        text: row.text ?? undefined,
        imageUrls: row.imageUrls,
      };
      if (row.action === 'CREATE') {
        const sourceKey = hooks.identity?.(about.key);
        const value = await commands.createManagedPost(
          userId,
          channelId,
          { title: row.title!, ...values },
          {
            groupId: row.groupRef ? resolveRef(row.groupRef, 'Group') : null,
            ...(row.editorial && { editorial: row.editorial }),
            ...(sourceKey && { sourceKey }),
          },
        );
        row.id = value.id;
        link(row);
        if (hypothesisIds?.length) await setHypotheses();
        return 'created';
      }
      await history.updateManagedPost(
        userId,
        channelId,
        row.id!,
        { title: row.title, ...values },
        ...(row.editorial
          ? [{ draftOnly: true as const, editorial: row.editorial }]
          : []),
      );
      link(row);
      if (hypothesisIds) await setHypotheses();
      return 'updated';
    });
  }
  progress.phase('posts', 'completed');

  progress.phase('schedule', 'started');
  const titles = new Map(
    (manifest.posts ?? []).map((post) => [post.ref, post.title ?? post.ref]),
  );
  /** Already so, although the run that did it could not say it. */
  const isSettled = async (
    postId: string,
    row: { action?: string; scheduledAt?: string },
  ) => {
    if (!hooks.resumed) return false;
    const post = await prisma.telegramManagedPost.findFirst({
      where: { id: postId, workspaceId, telegramChannelId: channelId },
      select: { status: true, scheduledAt: true, publishedAt: true },
    });
    if (row.action === 'UNSCHEDULE') return post?.status === 'DRAFT';
    return isScheduledAsAsked({ scheduledAt: row.scheduledAt! }, post);
  };
  for (const [index, row] of (manifest.schedule ?? []).entries()) {
    const action = row.action ?? 'SCHEDULE';
    const name = row.postRef
      ? (titles.get(row.postRef) ?? row.postRef)
      : row.postId;
    const time =
      row.scheduledAt ??
      (action === 'UNSCHEDULE' ? 'return to drafts' : 'no date');
    await step(
      row,
      {
        section: 'schedule',
        counted: 'schedule',
        key: `schedule:${index}`,
        ref: row.postRef ?? row.postId ?? 'schedule',
        label: `${name} · ${time}`,
        action,
      },
      async () => {
        const postId =
          row.postId ?? (row.postRef ? refs.get(row.postRef) : undefined);
        if (!postId)
          throw dependencyFailed('Post operation did not produce an id');
        const settled = await isSettled(postId, row);
        if (action === 'UNSCHEDULE') {
          if (!settled)
            await publication.returnManagedPostToDraft(
              userId,
              channelId,
              postId,
            );
          return 'unscheduled';
        }
        if (!settled)
          await publication.scheduleManagedPost(userId, channelId, postId, {
            scheduledAt: row.scheduledAt!,
            publicationSlotId:
              row.placementMode === 'CUSTOM'
                ? undefined
                : row.slotId?.trim() || undefined,
          });
        row.postId = postId;
        return 'scheduled';
      },
    );
  }
  progress.phase('schedule', 'completed');

  progress.phase('deletions', 'started');
  const removals = [
    {
      counted: 'posts',
      kind: 'post',
      remove: (id: string) => moves.deleteManagedPost(userId, channelId, id),
    },
    {
      counted: 'hypotheses',
      kind: 'hypothesis',
      remove: (id: string) => hypotheses.remove(userId, channelId, id),
    },
    {
      counted: 'groups',
      kind: 'group',
      remove: (id: string) => groups.deletePostGroup(userId, id),
    },
  ] as const;
  for (const { counted, kind, remove: removeOne } of removals) {
    for (const row of manifest.delete?.[counted] ?? []) {
      const key = `delete:${kind}:${row.id}`;
      await step(
        row,
        {
          section: 'deletions',
          counted,
          key,
          ref: key,
          label: `${kind} ${row.id}`,
          action: 'DELETE',
        },
        () => remove(() => removeOne(row.id)),
      );
    }
  }
  progress.phase('deletions', 'completed');
  return [
    results.groups,
    results.hypotheses,
    results.posts,
    results.schedule,
  ];
}

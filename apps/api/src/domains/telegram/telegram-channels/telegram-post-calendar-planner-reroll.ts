import { Prisma } from '@prisma/client';
import type {
  TelegramPostPlannerApplyResult,
  TelegramPostPlannerAssignment,
} from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { slotsOutsideAdTops } from './telegram-ad-tops';
import type { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import {
  loadUnmovedPlannerPosts,
  type EligiblePlannerPost,
} from './telegram-post-calendar-planner-eligible-posts';
import {
  pickPlannerPostForSlot,
  plannerAssignment,
} from './telegram-post-calendar-planner-utils';
import { telegramPostsBadRequest } from './telegram-posts.errors';

/** A post about to go out keeps its place. */
const LEAD_MS = 10 * 60_000;

type Scope = { workspaceId: string; telegramChannelId: string };

export async function recordPlannerAssignment(
  db: Prisma.TransactionClient,
  scope: Scope,
  assignment: TelegramPostPlannerAssignment,
  plannerRunId: string,
) {
  const generatedAt = new Date().toISOString();
  const { count } = await db.telegramManagedPost.updateMany({
    where: { id: assignment.postId, ...scope },
    data: {
      plannerFormatId: assignment.formatId,
      plannerSlotId: assignment.slotId,
      plannerRunId,
      plannerPlannedAt: new Date(generatedAt),
      plannerProvenance: {
        ...assignment.provenance,
        generatedAt,
        plannerRunId,
      } satisfies Prisma.InputJsonObject,
    },
  });
  return count === 1;
}

/**
 * Gives the times of auto-planned posts to other drafts, one time after another.
 * The draft is scheduled before the old post leaves, so a crash or a refusal at
 * any step never leaves a planned post without a time, and planned posts never
 * trade times with each other. Each post is checked again right before each step.
 */
export async function replacePlannedPosts(input: {
  prisma: PrismaService;
  publication: Pick<
    TelegramManagedPostPublicationService,
    'publishManagedPost' | 'returnManagedPostToDraft'
  >;
  userId: string;
  scope: Scope;
  day: string;
  bounds: { start: Date; end: Date };
  timezone: string;
  drafts: EligiblePlannerPost[];
  acceptsFormat: (formatId: string | null) => boolean;
  limit: number;
  plannerRunId: string;
}) {
  const { prisma, publication, userId, scope, day, bounds, timezone } = input;
  const channelId = scope.telegramChannelId;
  const replaceable = async (postId?: string) => {
    const posts = await loadUnmovedPlannerPosts(
      prisma,
      scope,
      day,
      bounds.start,
      bounds.end,
      timezone,
      postId,
    );
    return slotsOutsideAdTops(
      prisma,
      scope,
      posts.flatMap(({ id, scheduledAt, plannerSlot }) =>
        plannerSlot && scheduledAt && +scheduledAt > Date.now() + LEAD_MS
          ? [{ id, scheduledAt, plannerSlot }]
          : [],
      ),
    );
  };
  const stillInPlace = async (post: { id: string; scheduledAt: Date }) =>
    (await replaceable(post.id)).some(
      ({ scheduledAt }) => +scheduledAt === +post.scheduledAt,
    );
  const statusOf = async (id: string) =>
    (
      await prisma.telegramManagedPost.findFirst({
        where: { id, ...scope },
        select: { status: true },
      })
    )?.status;

  const drafts = [...input.drafts];
  const done: TelegramPostPlannerAssignment[] = [];
  const failed: { postId: string; title: string; error: string }[] = [];
  const withdrawnIds: string[] = [];
  for (const post of await replaceable()) {
    if (done.length >= input.limit) break;
    if (!input.acceptsFormat(post.plannerSlot.formatId)) continue;
    const index = pickPlannerPostForSlot(drafts, post.plannerSlot);
    if (index < 0 || !(await stillInPlace(post))) continue;
    const [draft] = drafts.splice(index, 1);
    if ((await statusOf(draft.id)) !== 'DRAFT') continue;
    const assignment = plannerAssignment(
      draft,
      { ...post.plannerSlot, date: day },
      post.scheduledAt,
    );
    let error: unknown;
    try {
      await publication.publishManagedPost(
        scope.workspaceId,
        channelId,
        draft.id,
        post.scheduledAt,
        'IMAGES_THEN_TEXT',
        userId,
      );
      await recordPlannerAssignment(
        prisma,
        scope,
        assignment,
        input.plannerRunId,
      );
      // A person may have moved the old post meanwhile: then it stays theirs.
      if (await stillInPlace(post))
        await publication.returnManagedPostToDraft(
          userId,
          channelId,
          post.id,
          false,
          post.scheduledAt,
        );
    } catch (reason) {
      error = reason;
    }
    // The database says what really happened: a failed call may still have worked.
    // A refused draft ends as FAILED with its reason and holds no time.
    const placed = await statusOf(draft.id);
    const stands = placed !== 'DRAFT' && placed !== 'FAILED';
    if ((await statusOf(post.id)) === 'DRAFT') {
      withdrawnIds.push(post.id);
      if (stands) {
        done.push(assignment);
        continue;
      }
    }
    if (stands)
      await publication
        .returnManagedPostToDraft(
          userId,
          channelId,
          draft.id,
          false,
          post.scheduledAt,
        )
        .catch((reason: unknown) => {
          // Nothing lost its time, but a person has to look at both posts.
          error = new Error(
            `The old post kept its time and "${draft.title}" stays scheduled: ${
              reason instanceof Error
                ? reason.message
                : 'could not be withdrawn'
            }`,
          );
        });
    failed.push({
      postId: draft.id,
      title: draft.title,
      error:
        error instanceof Error
          ? error.message
          : 'The planned post changed during the reroll and kept its place',
    });
  }
  return { done, failed, withdrawnIds };
}

export const noPlannerAssignments = () =>
  telegramPostsBadRequest(
    'TELEGRAM_POST_PLANNER_NO_ASSIGNMENTS',
    'Planner produced no assignments',
  );

/** One answer for the replaced times and the free ones filled after them. */
export function withReplacedPosts(
  filled: Omit<TelegramPostPlannerApplyResult, 'schedule'> & {
    schedule?: TelegramPostPlannerApplyResult['schedule'];
  },
  done: TelegramPostPlannerAssignment[],
  failed: { postId: string; title: string; error: string }[],
): TelegramPostPlannerApplyResult {
  const { preview, schedule } = filled;
  const items = [
    ...done.map(({ postId, title, scheduledAt }) => ({
      postId,
      title,
      scheduledAt,
      newStatus: 'SCHEDULED',
      action: 'SCHEDULED' as const,
      success: true,
    })),
    ...failed.map((item) => ({
      ...item,
      action: 'FAILED' as const,
      success: false,
    })),
    ...(schedule?.results ?? []),
  ];
  const total = items.length;
  return {
    plannerRunId: filled.plannerRunId,
    preview: {
      ...preview,
      assignments: [...done, ...preview.assignments].sort((a, b) =>
        a.scheduledAt.localeCompare(b.scheduledAt),
      ),
      summary: {
        ...preview.summary,
        availableSlots: preview.summary.availableSlots + done.length,
        plannedPosts: preview.assignments.length + done.length,
      },
    },
    schedule: {
      action: schedule?.action ?? 'SCHEDULE_SEQUENCE',
      total,
      successCount: (schedule?.successCount ?? 0) + done.length,
      failedCount: (schedule?.failedCount ?? 0) + failed.length,
      skippedCount: schedule?.skippedCount ?? 0,
      results: items.map((item, index) => ({
        ...item,
        index: index + 1,
        total,
      })),
    },
  };
}

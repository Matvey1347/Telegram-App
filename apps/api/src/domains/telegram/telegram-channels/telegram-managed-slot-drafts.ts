import type { Prisma } from '@prisma/client';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import type { TelegramSlotDraftsResult } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { publicationSlotHolderWhere } from './telegram-managed-post-publication-slot';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far the previous and the next post are looked for. */
const NEIGHBOUR_DAYS = 14;

type Shape = { imageUrls: string[]; mediaItems: Prisma.JsonValue };

function media({ imageUrls, mediaItems }: Shape) {
  const items = Array.isArray(mediaItems) ? mediaItems : [];
  if (items.length > 1 || imageUrls.length > 1) return 'album';
  const [item] = items;
  if (
    item &&
    typeof item === 'object' &&
    !Array.isArray(item) &&
    typeof item.kind === 'string'
  )
    return item.kind.toLowerCase();
  return imageUrls.length ? 'photo' : 'text';
}

/**
 * Drafts that can go out at `at`: nothing is written and nothing is scheduled.
 * A draft with the rubric or planner format of the previous or next post is left out;
 * one that only looks like them (same kind of media) goes to the end.
 * `replacing` is the post that gives its time away: it is no neighbour, and only
 * a draft without buttons can take the place over.
 */
export async function findSlotDrafts(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
  at: Date,
  replacing?: string,
  now = new Date(),
): Promise<TelegramSlotDraftsResult> {
  const channel = { workspaceId, telegramChannelId: channelId };
  const settings = await prisma.telegramAiPostingSettings.findFirst({
    where: channel,
    select: { draftExpirationDays: true },
  });
  const expiredBefore = new Date(
    now.getTime() - (settings?.draftExpirationDays ?? 30) * DAY_MS,
  );
  const around = {
    gte: new Date(at.getTime() - NEIGHBOUR_DAYS * DAY_MS),
    lte: new Date(at.getTime() + NEIGHBOUR_DAYS * DAY_MS),
  };
  const [planned, found] = await Promise.all([
    prisma.telegramManagedPost.findMany({
      where: {
        ...channel,
        ...(replacing && { id: { not: replacing } }),
        AND: [publicationSlotHolderWhere],
        OR: [
          { scheduledAt: around },
          { scheduledAt: null, publishedAt: around },
        ],
      },
      select: {
        scheduledAt: true,
        publishedAt: true,
        aiPostingRubricId: true,
        plannerFormatId: true,
        imageUrls: true,
        mediaItems: true,
      },
    }),
    prisma.telegramManagedPost.findMany({
      where: {
        ...channel,
        origin: 'SYSTEM',
        status: 'DRAFT',
        aiPostingRecheckRequired: false,
        // A draft held for an ad, a VP or a bot link is not the channel's own post.
        adSalePlacements: { none: {} },
        mutualPromotionDelivery: { is: null },
        postBatchDelivery: { is: null },
        botAdLink: { is: null },
        AND: [
          {
            OR: [
              { aiPostingReviewStatus: null },
              { aiPostingReviewStatus: 'APPROVED' },
            ],
          },
          {
            OR: [
              { aiPostingGeneration: { is: null } },
              { createdAt: { gte: expiredBefore } },
            ],
          },
          { OR: [{ text: { not: null } }, { imageUrls: { isEmpty: false } }] },
        ],
      },
      select: {
        id: true,
        title: true,
        updatedAt: true,
        text: true,
        imageUrls: true,
        mediaItems: true,
        buttonRows: true,
        aiPostingRubricId: true,
        plannerFormatId: true,
      },
      orderBy: [{ groupPosition: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    }),
  ]);
  const timed = planned
    .map((post) => ({
      ...post,
      time: (post.scheduledAt ?? post.publishedAt)!.getTime(),
    }))
    .sort((a, b) => a.time - b.time);
  const neighbours = [
    timed.filter((post) => post.time < at.getTime()).at(-1),
    timed.find((post) => post.time >= at.getTime()),
  ].filter((post) => post !== undefined);
  const ready = replacing
    ? found.filter(
        ({ buttonRows }) => !normalizeTelegramPostButtonRows(buttonRows).length,
      )
    : found;
  const fresh = ready.filter(
    (draft) =>
      (draft.text?.trim() ||
        draft.imageUrls.length ||
        media(draft) !== 'text') &&
      !neighbours.some(
        (post) =>
          (draft.aiPostingRubricId &&
            draft.aiPostingRubricId === post.aiPostingRubricId) ||
          (draft.plannerFormatId &&
            draft.plannerFormatId === post.plannerFormatId),
      ),
  );
  const likeNeighbour = (draft: Shape) =>
    Number(neighbours.some((post) => media(post) === media(draft)));
  return {
    sameTypeSkipped: ready.length - fresh.length,
    withButtonsSkipped: found.length - ready.length,
    drafts: fresh
      .sort((a, b) => likeNeighbour(a) - likeNeighbour(b))
      .slice(0, 10)
      .map(
        ({
          id,
          updatedAt,
          title,
          text,
          imageUrls,
          mediaItems,
          buttonRows,
        }) => ({
          id,
          updatedAt: updatedAt.toISOString(),
          title,
          text,
          imageUrls,
          mediaItems: (mediaItems ??
            []) as TelegramSlotDraftsResult['drafts'][number]['mediaItems'],
          buttonRows:
            buttonRows as TelegramSlotDraftsResult['drafts'][number]['buttonRows'],
        }),
      ),
  };
}

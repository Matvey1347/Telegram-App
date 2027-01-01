import { HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  sendChecksSelect,
  sendChecksStopped,
  UNCERTAIN_SEND_STATUSES,
} from './managed-post-unknown-check';
import { assertScheduleLinks } from './telegram-managed-post-link-guard';
import { validPostMediaUrls } from './telegram-managed-post-media-storage.service';
import { assertNoIdenticalSchedule } from './telegram-managed-post-schedule-admission';
import {
  telegramPostsBadRequest,
  telegramPostsConflict,
} from './telegram-posts.errors';

const UNCERTAIN = { status: { in: UNCERTAIN_SEND_STATUSES } };

/**
 * Telegram may hold this post although its record does not say so: it is being
 * sent, or the answer to its send was lost. A copy that was found (published
 * with message IDs) or already removed keeps its old journal and is settled.
 */
export const unsettledSendWhere = {
  OR: [
    { status: 'PUBLISHING' },
    {
      telegramRemoteStatus: { not: 'AUTO_DELETED' },
      NOT: { status: 'PUBLISHED', telegramMessageIds: { isEmpty: false } },
      OR: [
        { sendOperations: { some: UNCERTAIN } },
        { nativeRecovery: { is: UNCERTAIN } },
      ],
    },
  ],
} satisfies Prisma.TelegramManagedPostWhereInput;

/** The code of an `assertSettledSends` refusal, null for any other error. */
export function unsettledSendCode(error: unknown) {
  const response = error instanceof HttpException && error.getResponse();
  const code =
    response && typeof response === 'object' && 'code' in response
      ? response.code
      : null;
  return code === 'TELEGRAM_POST_SEND_CHECKS_STOPPED' ||
    code === 'TELEGRAM_POST_SEND_UNCONFIRMED'
    ? code
    : null;
}

/** Deleting such a post would drop the only trace of what Telegram got. */
export async function assertSettledSends(
  prisma: PrismaService,
  workspaceId: string,
  postIds: string[],
) {
  const unsettled = await prisma.telegramManagedPost.findMany({
    where: { workspaceId, id: { in: postIds }, AND: [unsettledSendWhere] },
    select: sendChecksSelect,
  });
  if (!unsettled.length) return;
  if (unsettled.some((post) => sendChecksStopped(post)))
    throw telegramPostsConflict(
      'TELEGRAM_POST_SEND_CHECKS_STOPPED',
      'Automatic checks stopped without an answer from Telegram. The current post was kept. Check the channel: in the post, save the link of the published message or confirm that it is not there, then try again.',
    );
  throw telegramPostsConflict(
    'TELEGRAM_POST_SEND_UNCONFIRMED',
    'Telegram has not confirmed yet whether the current post was published. It was kept. Try again in a few minutes.',
  );
}

export type ReplacementPost = {
  telegramChannelId: string;
  /** Absent when the post goes out at once. */
  scheduledAt?: Date;
  post: {
    text?: string | null;
    imageUrls?: string[];
    mediaItems?: unknown[];
    buttonRows?: unknown;
  };
};

/**
 * The known refusals of the new post (content, media, links, an identical
 * schedule) are asked before the old posts are removed: a refusal afterwards
 * would leave the channel without either post.
 */
export async function assertReplaceable(
  prisma: PrismaService,
  workspaceId: string,
  replacedPostIds: string[],
  replacements: ReplacementPost[],
) {
  await assertSettledSends(prisma, workspaceId, replacedPostIds);
  for (const { telegramChannelId, scheduledAt, post } of replacements) {
    const media = validPostMediaUrls(post.mediaItems, post.imageUrls);
    const content = {
      text: post.text ?? null,
      imageUrls: media.imageUrls,
      mediaItems: media.mediaItems as unknown as Prisma.JsonValue,
      buttonRows: (post.buttonRows ?? []) as Prisma.JsonValue,
    };
    if (!content.text?.trim() && !media.mediaItems.length)
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_CONTENT_REQUIRED',
        'Text or at least one image is required',
      );
    for (const id of replacedPostIds)
      await assertScheduleLinks(
        prisma,
        workspaceId,
        { id, text: content.text },
        scheduledAt ?? new Date(),
      );
    if (scheduledAt)
      await assertNoIdenticalSchedule(
        prisma,
        { workspaceId, telegramChannelId, ...content },
        scheduledAt,
        replacedPostIds,
      );
  }
}

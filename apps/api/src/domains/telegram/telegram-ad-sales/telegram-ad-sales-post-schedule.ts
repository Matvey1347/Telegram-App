import { HttpException } from '@nestjs/common';
import { AD_POST_MOVE_TOO_CLOSE } from '@telegram-system/shared';
import { badRequest } from '../../../common/http/structured-http-error';
import type { ScheduleTelegramManagedPostDto } from '../telegram-channels/dto';
import { MANAGED_POST_MOVE_MARGIN_MS } from '../telegram-channels/telegram-managed-post-move-request.service';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

/** Telegram keeps whole seconds. */
const sameSecond = (left: Date | null, right: Date) =>
  left !== null && Math.floor(+left / 1000) === Math.floor(+right / 1000);

/** The time a post is meant to go out at: a move Telegram has not confirmed yet counts. */
export const plannedPostTime = (post: {
  scheduledAt: Date | null;
  scheduleTargetAt?: Date | null;
}) => post.scheduleTargetAt ?? post.scheduledAt;

/**
 * Prepares giving the post of an ad a time; the returned function does it.
 *
 * A post already waiting in Telegram's own queue keeps its messages and only
 * changes their time (docs/telegram/PUBLICATION_RELIABILITY.md, "Moving a
 * scheduled post by intent"), so the ad can never go out twice. Everything
 * else is scheduled the usual way. A time that cannot be moved is refused
 * here, before the caller saves anything.
 */
export async function prepareAdPostSchedule(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'prisma'
    | 'telegramManagedPostMoveRequestService'
    | 'telegramManagedPostPublicationService'
  >,
  input: {
    userId: string;
    workspaceId: string;
    telegramChannelId: string;
    managedPostId: string;
    scheduledAt: Date;
    longTextMode?: ScheduleTelegramManagedPostDto['longTextMode'];
  },
): Promise<() => Promise<void>> {
  const {
    workspaceId,
    telegramChannelId,
    managedPostId,
    scheduledAt: to,
  } = input;
  const find = () =>
    operations.prisma.telegramManagedPost.findFirst({
      where: {
        id: managedPostId,
        workspaceId,
        telegramChannelId,
        status: 'SCHEDULED',
        telegramScheduledMessageIds: { isEmpty: false },
      },
      select: {
        scheduledAt: true,
        scheduleTargetAt: true,
        deliveryClaimOwner: true,
      },
    });
  const post = await find();
  const from = post && plannedPostTime(post);
  if (!post || !from)
    return async () => {
      await operations.telegramManagedPostPublicationService.scheduleManagedPost(
        input.userId,
        telegramChannelId,
        managedPostId,
        {
          scheduledAt: to.toISOString(),
          ...(input.longTextMode && { longTextMode: input.longTextMode }),
        },
      );
    };
  // Telegram already holds this time, for example when a stopped save is repeated.
  if (
    sameSecond(from, to) &&
    sameSecond(post.scheduledAt, to) &&
    !post.deliveryClaimOwner
  )
    return () => Promise.resolve();
  const ahead = Date.now() + MANAGED_POST_MOVE_MARGIN_MS;
  if (+to <= ahead || +from <= ahead)
    throw badRequest(
      AD_POST_MOVE_TOO_CLOSE,
      'The post already waits in Telegram: both its current and its new time must be more than ten minutes ahead.',
    );
  return async () => {
    try {
      await operations.telegramManagedPostMoveRequestService.request({
        workspaceId,
        postId: managedPostId,
        from,
        to,
      });
    } catch (error) {
      // A refusal moved nothing. After any other error the stored request may
      // stand and be carried out later; then the deal has to show its time.
      const current = error instanceof HttpException ? null : await find();
      if (!sameSecond(current?.scheduleTargetAt ?? null, to)) throw error;
    }
  };
}

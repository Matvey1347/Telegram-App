import type { PrismaService } from '../../../prisma/prisma.service';
import type { ReplaceTelegramManagedPostDto } from './dto';
import type { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { organicManagedPostWhere } from './telegram-managed-draft-editorial';
import type { NativeCancellationPost } from './telegram-managed-post-native-cancellation';
import { ScheduleRefusedError } from './telegram-managed-post-publication-slot';
import type { TelegramManagedPostBrandingService } from './telegram-managed-post-branding.service';
import type { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import {
  returnedToDraftData,
  returnToDraftWhere,
} from './telegram-managed-post-return-to-draft';
import {
  keptByBotData,
  type NativeCancellationReplacement,
} from './telegram-managed-post-replacement-recovery';
import type { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import type { TelegramPostGroupsService } from './telegram-post-groups.service';
import { managedPostNotFound } from './telegram-posts.errors';
import {
  assertNoScheduledLinkDependants,
  assertScheduleLinks,
} from './telegram-managed-post-link-guard';

/**
 * Telegram has to confirm the cancellation well before it would publish, and an
 * interrupted one has to be recovered (90 s lease) before that time as well.
 */
const NATIVE_LEAD_MS = 5 * 60_000;

type Dependencies = {
  prisma: PrismaService;
  support: Pick<TelegramChannelsSupportService, 'workspace'>;
  revisions: TelegramManagedPostRevisionStore;
  groups: TelegramPostGroupsService;
  publisher: TelegramManagedPostPublisherService;
  brand: TelegramManagedPostBrandingService['apply'];
  cancelScheduled: (
    workspaceId: string,
    post: NativeCancellationPost,
    replacement: NativeCancellationReplacement,
  ) => Promise<string | null | undefined>;
};

const refused = (message: string) =>
  new ScheduleRefusedError({ code: 'TELEGRAM_POST_NOT_SCHEDULED', message });

/**
 * A ready draft takes the exact time of a scheduled post of the channel, and
 * that post returns to drafts. Both rows change in one transaction, so the two
 * never go out together and the time never belongs to nobody. A native post is
 * first cancelled in Telegram with its acknowledgement; if the draft is then
 * refused, the old post keeps its time through the bot.
 */
export async function replaceScheduledPost(
  deps: Dependencies,
  userId: string,
  channelId: string,
  postId: string,
  dto: ReplaceTelegramManagedPostDto,
) {
  const { prisma, publisher, revisions, groups } = deps;
  const workspaceId = await deps.support.workspace(userId);
  const post = await prisma.telegramManagedPost.findFirst({
    where: { id: postId, workspaceId, telegramChannelId: channelId },
    include: { telegramChannel: true },
  });
  if (!post) throw managedPostNotFound();
  const own = await prisma.telegramManagedPost.findFirst({
    where: {
      ...organicManagedPostWhere({ workspaceId, telegramChannelId: channelId }),
      id: postId,
      origin: 'SYSTEM',
      botAdLink: { is: null },
      scheduleTargetAt: null,
      sendOperations: {
        none: { status: { notIn: ['BLOCKED', 'SENDER_REFUSED', 'REJECTED'] } },
      },
    },
    select: { id: true },
  });
  const { scheduledAt } = post;
  if (!own || post.status !== 'SCHEDULED' || !scheduledAt)
    throw refused('Only a scheduled post of the channel can be replaced');
  if (+scheduledAt !== Date.parse(dto.scheduledAt))
    throw refused('The post was moved to another time');
  // An acknowledged cancellation left by a crash is finished at any time.
  const native =
    post.telegramScheduledMessageIds.length > 0 &&
    !post.deliveryClaimOwner?.startsWith('native-cancel-acked:');
  if (+scheduledAt <= Date.now() + (native ? NATIVE_LEAD_MS : 0))
    throw refused('The post is about to go out and can no longer be replaced');

  await assertNoScheduledLinkDependants(prisma, workspaceId, postId);
  const draft = await prisma.telegramManagedPost.findFirst({
    where: { id: dto.draftId, workspaceId, telegramChannelId: channelId },
    select: { id: true, text: true },
  });
  if (draft) await assertScheduleLinks(prisma, workspaceId, draft, scheduledAt);

  // Before the old post leaves Telegram: the draft takes its time complete.
  const reviewedUpdatedAt = new Date(dto.draftUpdatedAt);
  const brandedAt = await deps.brand({
    workspaceId,
    channelId,
    postId: dto.draftId,
    actorUserId: userId,
    reviewedUpdatedAt,
  });

  let cancelled: { claim: string; sourceId: string } | undefined;
  try {
    return await publisher.publishManagedPost(
      workspaceId,
      channelId,
      dto.draftId,
      scheduledAt,
      'CAPTION_THEN_TEXT',
      userId,
      false,
      undefined,
      {
        publicationSlotId: post.publicationSlotId ?? undefined,
        expectedUpdatedAt: brandedAt ?? reviewedUpdatedAt,
        replaces: {
          cancel: async ({ sourceId }) => {
            const claim = await deps.cancelScheduled(workspaceId, post, {
              sourceId,
            });
            if (claim) cancelled = { claim, sourceId };
          },
          toDraft: async (tx) => {
            await revisions.createManagedPostRevision(
              tx,
              post,
              'before_return_to_draft',
              userId,
            );
            const { count } = await tx.telegramManagedPost.updateMany({
              where: {
                id: postId,
                workspaceId,
                telegramChannelId: channelId,
                ...returnToDraftWhere(post, cancelled?.claim),
              },
              data: returnedToDraftData(false),
            });
            if (count !== 1)
              throw refused('The post changed meanwhile. Look at it again.');
            if (post.groupId)
              await groups.normalizePostGroupNumbering(tx, post.groupId);
          },
        },
      },
    );
  } catch (error) {
    // Out of Telegram's queue, but nothing took its place: the bot sends it.
    if (cancelled)
      await prisma.telegramManagedPost.updateMany({
        where: {
          id: postId,
          workspaceId,
          status: 'SCHEDULED',
          scheduledAt,
          deliveryClaimOwner: cancelled.claim,
        },
        data: keptByBotData(cancelled.sourceId),
      });
    throw error;
  }
}

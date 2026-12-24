import { Logger } from '@nestjs/common';
import type {
  Prisma,
  TelegramChannel,
  TelegramManagedPost,
} from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { rescheduleContext } from './telegram-managed-post-rescheduler.remote';
import {
  deleteRejectedSendOperations,
  releaseManagedPostSchedule,
  type ManualScheduleCommit,
} from './telegram-managed-post-schedule-admission';
import { isDefiniteSendRejection } from './telegram-managed-post-send-journal.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';

/** Longer than the publication deadline: a younger admission may be in flight. */
const IN_FLIGHT_MS = 2 * 60_000;
/** Telegram publishes a scheduled message within seconds of its time. */
const PUBLISH_LAG_MS = 60_000;
/** Background repeats of a failed write of accepted schedule IDs. */
const SAVE_RETRY_DELAYS_MS = [2_000, 15_000, 60_000, 300_000];

function retryLater(save: () => Promise<unknown>, attempt = 0) {
  if (attempt >= SAVE_RETRY_DELAYS_MS.length) return;
  setTimeout(() => {
    save().catch(() => retryLater(save, attempt + 1));
  }, SAVE_RETRY_DELAYS_MS[attempt]).unref();
}

/** One publish call's admission: `admit` takes it before the send. */
export function trackScheduleAdmission(prisma: PrismaService, postId: string) {
  let running: Promise<unknown> | undefined;
  let held = false;
  let saveAccepted: (() => Promise<unknown>) | undefined;
  let saved = false;
  let fence: Pick<
    Prisma.TelegramManagedPostWhereInput,
    'telegramScheduledMessageIds' | 'deliveryClaimOwner'
  > = {};
  return {
    get held() {
      return held;
    },
    /** The projection releases only an admission still held by this call. */
    get unreleased() {
      return held && !saved;
    },
    /** Once the IDs are saved, a late projection may not replace newer ones. */
    get projectionFence() {
      return saved ? fence : {};
    },
    async admit(admission: Promise<unknown>) {
      running = admission;
      await admission;
      held = true;
    },
    /**
     * Keeps the IDs Telegram accepted in a single statement, outside the
     * projection transaction and its timeout. A replacement keeps its own
     * acknowledgement, so it is left alone.
     */
    async accept(
      post: Pick<
        TelegramManagedPost,
        | 'id'
        | 'workspaceId'
        | 'telegramChannelId'
        | 'deliveryClaimOwner'
        | 'telegramScheduledMessageIds'
      >,
      messageIds: string[],
      scheduledAt: Date | undefined,
      { sourceId }: { sourceId: string },
      manualSchedule?: ManualScheduleCommit,
    ) {
      if (!held || !scheduledAt || !messageIds.length) return;
      if (rescheduleContext.getStore() || managedPostDeliveryContext.getStore())
        return;
      fence = {
        telegramScheduledMessageIds: { equals: messageIds },
        deliveryClaimOwner: post.deliveryClaimOwner ?? null,
      };
      // Taken before the send: an earlier attempt may have left IDs behind.
      const previousIds = [...post.telegramScheduledMessageIds];
      // One batch: the IDs, the manual request's slot and journal reset, and
      // the release of the admission commit together.
      saveAccepted = () =>
        prisma.$transaction([
          prisma.telegramManagedPost.updateMany({
            where: {
              id: post.id,
              workspaceId: post.workspaceId,
              telegramChannelId: post.telegramChannelId,
              status: { not: 'PUBLISHED' },
              // A late repeat never replaces IDs saved since.
              telegramScheduledMessageIds: { equals: previousIds },
            },
            data: {
              status: 'SCHEDULED',
              telegramRemoteStatus: 'SCHEDULED',
              scheduleMode: 'TELEGRAM_NATIVE',
              botOnlySchedule: false,
              scheduledAt,
              publishedAt: null,
              deleteAt: null,
              telegramScheduledMessageIds: messageIds,
              telegramMessageIds: [],
              telegramMessageUrls: [],
              telegramIdVerificationStatus: 'UNVERIFIED',
              sourceType: 'MTPROTO',
              sourceId,
              lastError: null,
              ...(manualSchedule && {
                publicationSlotId: manualSchedule.publicationSlotId,
              }),
            },
          }),
          ...(manualSchedule
            ? [deleteRejectedSendOperations(prisma, post)]
            : []),
          prisma.telegramManagedPostScheduleAdmission.deleteMany({
            where: { postId },
          }),
        ]);
      // The projection still runs; `recover` repeats this if it fails.
      await saveAccepted().then(
        () => (saved = true),
        () => undefined,
      );
    },
    /**
     * True when an accepted schedule is saved although the projection failed.
     * Throws while it cannot be saved: the post must not be recorded FAILED.
     */
    async recover() {
      if (!saveAccepted) return false;
      // Saved already: repeating it could release a newer admission.
      if (saved) return true;
      try {
        await saveAccepted();
      } catch {
        retryLater(saveAccepted);
        Logger.warn(
          `Accepted schedule of post ${postId} is not saved yet`,
          'TelegramManagedPostPublisher',
        );
        throw stillHeld(
          'Telegram accepted the schedule, but saving it failed. It will be saved automatically; do not send it again.',
        );
      }
      return true;
    },
    releaseIfRefused: (error: unknown) =>
      releaseRefusedScheduleAdmission(prisma, postId, running, held, error),
  };
}

/** A definite non-send frees the post; an unclear outcome keeps it held. */
export async function releaseRefusedScheduleAdmission(
  prisma: PrismaService,
  postId: string,
  admission: Promise<unknown> | undefined,
  held: boolean,
  error: unknown,
) {
  if (!admission || !isDefiniteSendRejection(error)) return;
  const release = () =>
    releaseManagedPostSchedule(prisma, postId).catch(() =>
      Logger.warn(
        `Schedule admission of post ${postId} was not released`,
        'TelegramManagedPostPublisher',
      ),
    );
  if (held) await release();
  // The deadline beat a running admission: release on commit, never wait here.
  else void admission.then(release, () => undefined);
}

const stillHeld = (message: string) =>
  telegramPostsBadRequest('TELEGRAM_POST_SCHEDULE_IN_PROGRESS', message);

/**
 * Owner action after an unclear outcome: release the admission only when
 * Telegram shows no message of this post. Nothing is sent or cancelled.
 */
export async function releaseUnconfirmedScheduleAdmission(input: {
  prisma: PrismaService;
  mtproto: TelegramMtprotoClient;
  access: TelegramChannelAccessService;
  workspaceId: string;
  channelId: string;
  postId: string;
}) {
  const { prisma, access, workspaceId, channelId, postId } = input;
  const admission =
    await prisma.telegramManagedPostScheduleAdmission.findUnique({
      where: { postId, workspaceId, channelId },
      include: { post: { include: { telegramChannel: true } } },
    });
  const post = admission?.post;
  if (
    !post ||
    (post.status !== 'FAILED' && post.status !== 'DRAFT') ||
    post.telegramScheduledMessageIds.length ||
    post.telegramMessageIds.length
  )
    return;
  if (Date.now() - +admission.createdAt < IN_FLIGHT_MS)
    throw stillHeld(
      'Scheduling may still be running. Check the post again in two minutes.',
    );

  // Each account has its own queue: only the sender's can prove absence, and
  // the accounts that may have sent an unrecorded attempt cannot be listed.
  if (!admission.sourceId)
    throw stillHeld(
      'This scheduling attempt did not record its sender account, so Telegram cannot be checked safely.',
    );
  await assertNothingAtScheduledTime({
    ...input,
    senderId: admission.sourceId,
    channel: post.telegramChannel,
    at: admission.scheduledAt.getTime(),
  });
  await prisma.$transaction(async (tx) => {
    // Locks the post row until commit, so no claim can start in between.
    const unclaimed = await tx.telegramManagedPost.updateMany({
      where: {
        id: postId,
        workspaceId,
        updatedAt: post.updatedAt,
        OR: [
          { deliveryClaimOwner: null },
          { deliveryClaimExpiresAt: { lte: new Date() } },
        ],
      },
      data: { lastTelegramSyncNote: 'Telegram queue checked by the owner.' },
    });
    if (!unclaimed.count)
      throw stillHeld('The post is busy or changed. Check it again.');
    await tx.telegramManagedPostScheduleAdmission.deleteMany({
      where: { postId, createdAt: admission.createdAt },
    });
  });
  return true;
}

async function assertNothingAtScheduledTime({
  prisma,
  mtproto,
  access,
  workspaceId,
  channelId,
  postId,
  senderId,
  channel,
  at,
}: Parameters<typeof releaseUnconfirmedScheduleAdmission>[0] & {
  senderId: string;
  channel: TelegramChannel;
  at: number;
}) {
  const account = await access.connectedAccount(
    workspaceId,
    channelId,
    senderId,
  );
  const remote = {
    ...access.accountCredentials(account),
    channel: access.mtprotoChannelReference(channel),
  };
  const queued = (
    await mtproto.getScheduledHistory({
      ...remote,
      requirePostingAccess: true,
    })
  ).filter(
    ({ date }) => date && Math.floor(Date.parse(date) / 1_000) * 1_000 === at,
  );
  let published: typeof queued = [];
  // A due message has left the queue: it may already be in the channel.
  if (at <= Date.now() + PUBLISH_LAG_MS) {
    const history = await mtproto.getManagedPostMessages({
      ...remote,
      publishedMessageIds: [],
      scheduledMessageIds: [],
      recentPublishedFrom: new Date(at - PUBLISH_LAG_MS),
      recentPublishedUntil: new Date(at + PUBLISH_LAG_MS),
    });
    if (!history.recentPublishedComplete)
      throw stillHeld('The channel history could not be read completely.');
    published = history.recentPublished.filter(
      ({ date }) => date && Math.abs(Date.parse(date) - at) <= PUBLISH_LAG_MS,
    );
  }
  for (const [field, messages] of [
    ['telegramScheduledMessageIds', queued],
    ['telegramMessageIds', published],
  ] as const) {
    if (!messages.length) continue;
    const owners = await prisma.telegramManagedPost.findMany({
      where: {
        id: { not: postId },
        workspaceId,
        telegramChannelId: channelId,
        [field]: { hasSome: messages.map(({ id }) => id) },
      },
      select: { telegramScheduledMessageIds: true, telegramMessageIds: true },
    });
    const known = new Set(owners.flatMap((owner) => owner[field]));
    if (messages.some(({ id }) => !known.has(id)))
      throw stillHeld(
        'Telegram has a message at the scheduled time that no post owns. Delete it in Telegram or link it to this post, then check again.',
      );
  }
}

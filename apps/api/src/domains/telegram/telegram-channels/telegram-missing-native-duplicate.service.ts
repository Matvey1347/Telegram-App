import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Prisma, WorkspaceRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  normalizeTelegramPostMediaItems,
  type TelegramPostMediaItem,
} from '@telegram-system/shared';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS } from '../../../config/telegram-legacy-withdrawal-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { withdrawalDigest } from './telegram-legacy-withdrawal-dispatch';
import {
  normalizeManagedPostMarkup,
  normalizeTelegramPlainText,
} from './telegram-managed-post-identity-text';
import { missingNativeDraftGuard } from './telegram-managed-post-missing-draft';
import { nativePostContentMatch } from './telegram-managed-post-rescheduler-repair';
import type { TelegramMissingNativeDuplicateDto } from './telegram-missing-native-duplicate.dto';
import { missingNativeDuplicateOperation as operation } from './telegram-scheduled-import-withdrawals';

const include = {
  telegramChannel: { select: { telegramChatId: true, username: true } },
} satisfies Prisma.TelegramManagedPostInclude;
const messageId = /^[1-9]\d{0,9}$/;

const refuse = (message: string) => new ConflictException(message);

/** Retires a local row only: this service must never send to or delete from Telegram. */
@Injectable()
export class TelegramMissingNativeDuplicateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
    @Inject(TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS)
    private readonly approvals: ReadonlySet<string>,
  ) {}

  async preview(
    userId: string,
    channelId: string,
    postId: string,
    publishedPostId: string,
  ) {
    const workspaceId = await this.ownerWorkspace(userId);
    return (await this.inspect(workspaceId, channelId, postId, publishedPostId))
      .preview;
  }

  async retire(
    userId: string,
    channelId: string,
    postId: string,
    input: TelegramMissingNativeDuplicateDto,
  ) {
    const workspaceId = await this.ownerWorkspace(userId);
    const { publishedPostId } = input;
    const approvalDigest = withdrawalDigest([
      operation,
      workspaceId,
      channelId,
      postId,
      publishedPostId,
      input.expectedRevision,
      input.approvedFingerprint,
    ]);
    if (!this.approvals.has(approvalDigest))
      throw new ForbiddenException('This missing duplicate is not approved.');
    const result = { postId, publishedPostId, status: 'retired' as const };

    // An exact replay reports the recorded outcome without another read or write.
    const recorded =
      await this.prisma.telegramManagedPostLegacyWithdrawal.findFirst({
        where: {
          postId,
          channelId,
          channel: { workspaceId },
          AND: [
            { evidence: { path: ['operation'], equals: operation } },
            { evidence: { path: ['approvalDigest'], equals: approvalDigest } },
          ],
        },
        select: { postId: true },
      });
    if (recorded) return result;

    const { preview, post, published, live } = await this.inspect(
      workspaceId,
      channelId,
      postId,
      publishedPostId,
    );
    if (preview.approvalDigest !== approvalDigest)
      throw refuse('The approved missing duplicate changed.');

    await this.prisma.$transaction(async (tx) => {
      // Lock both rows in one order, then recheck everything against live data.
      await tx.$queryRaw`SELECT id FROM "TelegramManagedPost" WHERE id IN (${postId}, ${publishedPostId}) ORDER BY id FOR UPDATE`;
      const keeper = await tx.telegramManagedPost.count({
        where: {
          ...publishedCopyWhere(workspaceId, channelId, publishedPostId),
          updatedAt: published.updatedAt,
        },
      });
      if (keeper !== 1) throw refuse('The published copy changed.');
      await this.assertUnshared(tx, post, published);
      const guard = await missingNativeDraftGuard(tx, post, publishedPostId);
      const retired = await tx.telegramManagedPost.updateMany({
        where: {
          AND: [guard, missingDuplicateWhere(workspaceId, channelId, postId)],
        },
        data: {
          // FAILED keeps the duplicate out of the draft stock and the calendar.
          status: 'FAILED',
          scheduledAt: null,
          publicationSlotId: null,
          statusPosition: null,
          telegramScheduledMessageIds: [],
          lastError: null,
          lastTelegramSyncedAt: new Date(),
          lastTelegramSyncNote:
            'Missing native duplicate retired without Telegram changes. The published copy was verified separately.',
        },
      });
      if (retired.count !== 1) throw refuse('The missing duplicate changed.');
      await tx.telegramManagedPostLegacyWithdrawal.create({
        data: {
          postId,
          managedPostId: postId,
          channelId,
          owner: `${operation}:${randomUUID()}`,
          evidence: {
            operation,
            outcome: 'FINALIZED',
            approvalDigest,
            verifiedAt: new Date().toISOString(),
            approvedByUserId: userId,
            published: { postId: publishedPostId, ...live },
            retired: {
              expectedRevision: preview.expectedRevision,
              scheduledAt: preview.scheduledAt,
              publicationSlotId: post.publicationSlotId,
              sourceId: preview.sourceId,
              scheduledMessageIds: post.telegramScheduledMessageIds,
            },
            // The shape the scheduled import reads to keep this ID retired.
            operatorWithdrawal: {
              telegramUserId: preview.telegramUserId,
              telegramChatId: preview.telegramChatId,
              original: post.telegramScheduledMessageIds.map((id) => ({
                id,
                date: telegramSecond(post.scheduledAt),
              })),
            },
          },
        },
      });
    });
    return result;
  }

  private async ownerWorkspace(userId: string) {
    const { workspaceId } = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
    ]);
    return workspaceId;
  }

  private async inspect(
    workspaceId: string,
    channelId: string,
    postId: string,
    publishedPostId: string,
  ) {
    if (
      typeof publishedPostId !== 'string' ||
      !publishedPostId ||
      publishedPostId === postId
    )
      throw refuse('A distinct published post is required.');
    const [post, published] = await Promise.all([
      this.prisma.telegramManagedPost.findFirst({
        where: missingDuplicateWhere(workspaceId, channelId, postId),
        include,
      }),
      this.prisma.telegramManagedPost.findFirst({
        where: publishedCopyWhere(workspaceId, channelId, publishedPostId),
      }),
    ]);
    const telegramChatId = post?.telegramChannel.telegramChatId;
    if (!post?.scheduledAt || !post.sourceId || !telegramChatId)
      throw refuse('No eligible future missing native duplicate was found.');
    if (!published?.publishedAt)
      throw refuse('No eligible verified published copy was found.');
    const [scheduledId] = post.telegramScheduledMessageIds;
    const [publishedId] = published.telegramMessageIds;
    if (
      post.telegramScheduledMessageIds.length !== 1 ||
      published.telegramMessageIds.length !== 1 ||
      !messageId.test(scheduledId) ||
      !messageId.test(publishedId)
    )
      throw refuse('Exactly one scheduled and one published ID are required.');

    const content = storedContent(post);
    if (!content.text || !isDeepStrictEqual(content, storedContent(published)))
      throw refuse('The published copy does not have identical content.');
    // Native schedules cannot carry inline buttons; album identity is not provable here.
    if (
      content.buttons.length ||
      content.media.length > 1 ||
      content.media.some(({ kind }) => kind !== 'PHOTO')
    )
      throw refuse('This content type cannot be verified exactly.');
    await this.assertUnshared(this.prisma, post, published);
    await missingNativeDraftGuard(this.prisma, post, publishedPostId);

    const account = await this.access.connectedAccount(
      workspaceId,
      channelId,
      post.sourceId,
    );
    if (!account.telegramUserId)
      throw refuse('The original Telegram sender is unavailable.');
    const live = await this.readTelegram(
      {
        ...this.access.accountCredentials(account),
        channel: this.access.mtprotoChannelReference(post.telegramChannel),
      },
      account.telegramUserId,
      { ...post, scheduledId },
      { ...published, publishedAt: published.publishedAt, publishedId },
      content.media.length,
    );

    const expectedRevision = post.updatedAt.toISOString();
    const scheduledAt = post.scheduledAt.toISOString();
    const approvedFingerprint = withdrawalDigest([
      post.sourceId,
      account.telegramUserId,
      telegramChatId,
      scheduledId,
      scheduledAt,
      post.publicationSlotId,
      content,
      live,
    ]);
    return {
      post,
      published,
      live,
      preview: {
        postId,
        publishedPostId,
        publishedMessageId: publishedId,
        scheduledAt,
        publicationSlotId: post.publicationSlotId,
        expectedRevision,
        approvedFingerprint,
        approvalDigest: withdrawalDigest([
          operation,
          workspaceId,
          channelId,
          postId,
          publishedPostId,
          expectedRevision,
          approvedFingerprint,
        ]),
        sourceId: post.sourceId,
        telegramUserId: account.telegramUserId,
        telegramChatId,
      },
    };
  }

  /** Any failed, partial or ambiguous read refuses; absence is never inferred from it. */
  private async readTelegram(
    connection: ReturnType<
      TelegramChannelAccessService['accountCredentials']
    > & {
      channel: ReturnType<
        TelegramChannelAccessService['mtprotoChannelReference']
      >;
    },
    expectedTelegramUserId: string,
    post: { scheduledId: string; text: string | null; createdAt: Date },
    published: { publishedId: string; publishedAt: Date },
    mediaCount: number,
  ) {
    const { scheduledId } = post;
    const { publishedId } = published;
    const text = normalizeManagedPostMarkup(post.text ?? '');
    const matches = nativePostContentMatch(text);
    const evidence = await (async () => {
      const [message, history] = await Promise.all([
        this.mtproto.getPublishedIdentity({
          ...connection,
          messageId: publishedId,
        }),
        this.mtproto.getManagedPostMessages({
          ...connection,
          publishedMessageIds: [],
          scheduledMessageIds: [scheduledId],
          recentPublishedFrom: new Date(
            Math.min(+post.createdAt, +published.publishedAt) - 1000,
          ),
          recentPublishedUntil: new Date(),
        }),
      ]);
      const queue = await this.mtproto.getScheduledHistory({
        ...connection,
        expectedTelegramUserId,
        requirePostingAccess: true,
      });
      return { message, history, queue };
    })().catch(() => {
      throw refuse('Complete Telegram evidence could not be read.');
    });
    const { message, history, queue } = evidence;
    if (!history.scheduledLookupComplete || !history.recentPublishedComplete)
      throw refuse('Telegram evidence is incomplete.');
    if (
      history.scheduled.some(({ id }) => id === scheduledId) ||
      queue.some((item) => item.id === scheduledId || matches(item))
    )
      throw refuse('A matching message is still scheduled in Telegram.');
    const copies = history.recentPublished.filter(matches);
    if (copies.length !== 1 || copies[0].id !== publishedId)
      throw refuse(
        'Telegram history does not show exactly one published copy.',
      );
    if (
      message.id !== publishedId ||
      !message.cancellationIdentity ||
      !message.date ||
      message.groupedId ||
      message.hasReplyMarkup !== false ||
      message.hasMedia !== Boolean(mediaCount) ||
      normalizeTelegramPlainText(message.text) !== text
    )
      throw refuse(
        'The live published message does not match the stored copy.',
      );
    return {
      messageId: publishedId,
      date: message.date,
      identity: message.cancellationIdentity,
    };
  }

  private async assertUnshared(
    db: Prisma.TransactionClient,
    post: {
      id: string;
      workspaceId: string;
      telegramChannelId: string;
      telegramScheduledMessageIds: string[];
    },
    published: { id: string; telegramMessageIds: string[] },
  ) {
    const shared = await db.telegramManagedPost.findFirst({
      where: {
        workspaceId: post.workspaceId,
        telegramChannelId: post.telegramChannelId,
        OR: [
          {
            id: { not: post.id },
            telegramScheduledMessageIds: {
              hasSome: post.telegramScheduledMessageIds,
            },
          },
          {
            id: { not: published.id },
            telegramMessageIds: { hasSome: published.telegramMessageIds },
          },
        ],
      },
      select: { id: true },
    });
    if (shared) throw refuse('A Telegram message is shared by multiple posts.');
  }
}

const telegramSecond = (date: Date | null) =>
  new Date(Math.floor(Number(date) / 1000) * 1000).toISOString();

function storedContent(post: {
  text: string | null;
  imageUrls: string[];
  mediaItems: Prisma.JsonValue;
  buttonRows: Prisma.JsonValue;
}): {
  text: string;
  media: TelegramPostMediaItem[];
  buttons: ReturnType<typeof normalizeTelegramPostButtonRows>;
} {
  return {
    text: post.text ?? '',
    media: normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls),
    buttons: normalizeTelegramPostButtonRows(post.buttonRows),
  };
}

/** Ads, mutual promotions and batches own their own delivery lanes. */
const ordinaryPost = {
  deliveryClaimOwner: null,
  scheduleTargetAt: null,
  botApiConversionIntent: { equals: Prisma.DbNull },
  adSalePlacements: { none: {} },
  botAdLink: { is: null },
  mutualPromotionDelivery: { is: null },
  postBatchDelivery: { is: null },
  telegramChannel: { is: { isActive: true } },
} satisfies Prisma.TelegramManagedPostWhereInput;

const missingDuplicateWhere = (
  workspaceId: string,
  telegramChannelId: string,
  id: string,
) =>
  ({
    ...ordinaryPost,
    id,
    workspaceId,
    telegramChannelId,
    origin: 'SYSTEM',
    status: 'SCHEDULED',
    scheduleMode: 'TELEGRAM_NATIVE',
    sourceType: 'MTPROTO',
    telegramRemoteStatus: 'MISSING',
    scheduledAt: { gt: new Date() },
    publishedAt: null,
    remoteImportKey: null,
    telegramPostId: null,
    telegramMessageIds: { isEmpty: true },
    telegramMessageUrls: { isEmpty: true },
    deliveryClaimExpiresAt: null,
    deliveryAttemptCount: 0,
    deliveryNextAttemptAt: null,
    deleteAfterHours: null,
    deleteAt: null,
    scheduleAdmission: { is: null },
    nativeRecovery: { is: null },
    legacyWithdrawal: { is: null },
    sendOperations: { none: {} },
  }) satisfies Prisma.TelegramManagedPostWhereInput;

const publishedCopyWhere = (
  workspaceId: string,
  telegramChannelId: string,
  id: string,
) =>
  ({
    ...ordinaryPost,
    id,
    workspaceId,
    telegramChannelId,
    status: 'PUBLISHED',
    telegramRemoteStatus: 'PUBLISHED',
    telegramIdVerificationStatus: 'VERIFIED',
    publishedAt: { lte: new Date() },
    sendOperations: {
      none: { status: { in: ['READY', 'STARTED', 'UNKNOWN'] } },
    },
    AND: [
      {
        OR: [
          { nativeRecovery: { is: null } },
          { nativeRecovery: { is: { status: { in: ['ACKED', 'REJECTED'] } } } },
        ],
      },
      {
        OR: [
          { telegramPost: { is: null } },
          { telegramPost: { is: { adSalePlacements: { none: {} } } } },
        ],
      },
    ],
  }) satisfies Prisma.TelegramManagedPostWhereInput;

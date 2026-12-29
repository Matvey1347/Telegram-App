import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { preflightBotApiConversion } from './managed-post-bot-api-conversion';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { missingNativeDraftGuard } from './telegram-managed-post-missing-draft';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { keptByBotData } from './telegram-managed-post-replacement-recovery';
import { ordinaryScheduledPostWhere } from './telegram-managed-post-rescheduler-repair';
import { readMissingFutureEvidence } from './telegram-missing-future-evidence';

type Dependencies = {
  prisma: PrismaService;
  mtproto: TelegramMtprotoClient;
  access: TelegramChannelAccessService;
  presentation: TelegramManagedPostPresentationService;
};

@Injectable()
export class TelegramMissingFutureRecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtproto: TelegramMtprotoClient,
    private readonly access: TelegramChannelAccessService,
    private readonly presentation: TelegramManagedPostPresentationService,
    private readonly support: TelegramChannelsSupportService,
  ) {}

  async recover(userId: string, channelId: string, postId: string) {
    const workspaceId = await this.support.workspace(userId);
    return recoverMissingFuturePost(
      {
        prisma: this.prisma,
        mtproto: this.mtproto,
        access: this.access,
        presentation: this.presentation,
      },
      workspaceId,
      channelId,
      postId,
    );
  }
}

/** Recover only a proved missing, ordinary native schedule; never send here. */
export async function recoverMissingFuturePost(
  { prisma, mtproto, access, presentation }: Dependencies,
  workspaceId: string,
  channelId: string,
  postId: string,
) {
  const refuse = () =>
    new ConflictException('The missing schedule cannot be recovered safely.');
  const post = await prisma.telegramManagedPost.findFirst({
    where: {
      ...ordinaryScheduledPostWhere(workspaceId, channelId),
      id: postId,
      origin: 'SYSTEM',
      scheduleMode: 'TELEGRAM_NATIVE',
      sourceType: 'MTPROTO',
      telegramRemoteStatus: { in: ['SCHEDULED', 'MISSING'] },
      scheduledAt: { gt: new Date(Date.now() + 15_000) },
      remoteImportKey: null,
      botAdLink: { is: null },
      legacyWithdrawal: { is: null },
      botApiConversionIntent: { equals: Prisma.DbNull },
    },
    include: { telegramChannel: true },
  });
  if (
    !post?.sourceId ||
    !post.scheduledAt ||
    !post.telegramScheduledMessageIds.length
  )
    throw refuse();
  const account = await access.connectedAccount(
    workspaceId,
    channelId,
    post.sourceId,
  );
  if (!account.telegramUserId) throw refuse();
  const conversion = await preflightBotApiConversion(
    post,
    post.telegramChannel,
    await access.sourcesForChannel(workspaceId, channelId),
    access,
    presentation,
    {},
  );
  if (conversion.richPhoto) throw refuse();
  await readMissingFutureEvidence(
    mtproto,
    {
      ...access.accountCredentials(account),
      channel: access.mtprotoChannelReference(post.telegramChannel),
    },
    {
      senderTelegramUserId: account.telegramUserId,
      scheduledIds: post.telegramScheduledMessageIds,
      text: post.text ?? '',
      createdAt: post.createdAt,
      scheduledAt: post.scheduledAt,
    },
  );
  await prisma.$transaction(
    async (tx) => {
      const guard = await missingNativeDraftGuard(tx, post, undefined, true);
      const overlap = await tx.telegramManagedPost.findFirst({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          id: { not: postId },
          telegramScheduledMessageIds: {
            hasSome: post.telegramScheduledMessageIds,
          },
        },
        select: { id: true },
      });
      if (overlap) throw refuse();
      const result = await tx.telegramManagedPost.updateMany({
        where: {
          ...guard,
          id: postId,
          workspaceId,
          telegramChannelId: channelId,
          scheduledAt: {
            equals: post.scheduledAt,
            gt: new Date(Date.now() + 15_000),
          },
          botApiConversionIntent: { equals: Prisma.DbNull },
          legacyWithdrawal: { is: null },
          botAdLink: { is: null },
          scheduleCheckAt: null,
          scheduleIntentTimes: { isEmpty: true },
        },
        data: {
          ...keptByBotData(conversion.source.sourceId),
          lastTelegramSyncNote:
            'Confirmed missing native schedule recovered for Bot API delivery.',
        },
      });
      if (result.count !== 1) throw refuse();
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  notifyScheduledTaskDueWorkChanged('telegram.managed_posts.publish_due');
}

import { Injectable, Logger } from '@nestjs/common';
import type { Prisma, TelegramManagedPost } from '@prisma/client';
import {
  normalizeTelegramPostMediaItems,
  type TelegramPostMediaItem,
} from '@telegram-system/shared';
import { productionOperatorRequest } from '@api/telegram/shared/mtproto/production-recovery-relay-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeChannelAvatarEmojiAlt } from './channel-avatar-emoji-alt';
import { TelegramAiPostingImageService } from './telegram-ai-posting-image.service';
import { organicManagedPostWhere } from './telegram-managed-draft-editorial';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import {
  applyChannelEnding,
  channelPostEnding,
  closingTelegramLinks,
} from './telegram-managed-post-ending';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';

const WATERMARK_TIMEOUT_MS = 10_000;

/** Our generated and prepared images; anything else has not passed the watermark. */
const isPreparedImage = (url: string) => {
  try {
    return new URL(url).pathname.includes('/telegram/post-images/');
  } catch {
    return false;
  }
};

/**
 * Gives an ordinary post the ending and watermark of its channel before it is
 * scheduled or published by hand. Ads, VP and batch posts are never touched,
 * a due delivery never enters here, and a failure never stops the publication.
 */
@Injectable()
export class TelegramManagedPostBrandingService {
  private readonly logger = new Logger(TelegramManagedPostBrandingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly images: TelegramAiPostingImageService,
    private readonly revisions: TelegramManagedPostRevisionStore,
  ) {}

  /** The new `updatedAt` when the post was changed, so a reviewed revision stays valid. */
  async apply(input: {
    workspaceId: string;
    channelId: string;
    postId: string;
    actorUserId?: string;
    reviewedUpdatedAt?: Date;
  }): Promise<Date | undefined> {
    if (
      managedPostDeliveryContext.getStore() ||
      productionOperatorRequest.getStore()
    )
      return undefined;
    try {
      return await this.brand(input);
    } catch (error) {
      this.logger.warn(
        `Post ${input.postId} goes out without channel branding: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return undefined;
    }
  }

  private async brand({
    workspaceId,
    channelId,
    postId,
    actorUserId,
    reviewedUpdatedAt,
  }: Parameters<TelegramManagedPostBrandingService['apply']>[0]) {
    const where: Prisma.TelegramManagedPostWhereInput = {
      ...organicManagedPostWhere({ workspaceId, telegramChannelId: channelId }),
      id: postId,
      origin: 'SYSTEM',
      status: { in: ['DRAFT', 'FAILED'] },
      botAdLink: { is: null },
      deliveryClaimOwner: null,
      telegramMessageIds: { isEmpty: true },
      // A part that Telegram may have accepted keeps the content it was sent with.
      sendOperations: {
        none: { status: { notIn: ['BLOCKED', 'SENDER_REFUSED', 'REJECTED'] } },
      },
    };
    const [post, settings] = await Promise.all([
      this.prisma.telegramManagedPost.findFirst({ where }),
      this.prisma.telegramAiPostingSettings.findFirst({
        where: { workspaceId, telegramChannelId: channelId },
        select: { configuration: true },
      }),
    ]);
    if (!post || !settings) return undefined;
    if (reviewedUpdatedAt && +post.updatedAt !== +reviewedUpdatedAt)
      return undefined;
    const media = normalizeTelegramPostMediaItems(
      post.mediaItems,
      post.imageUrls,
    );
    if (!post.text?.trim() && !media.length) return undefined;
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId },
      select: {
        title: true,
        username: true,
        description: true,
        inviteLink: true,
        photoUrl: true,
        defaultInviteLink: { select: { url: true, isRevoked: true } },
        publicInviteLink: { select: { url: true, isRevoked: true } },
        presentationIcon: true,
      },
    });
    if (!channel) return undefined;
    const config = settings.configuration as Record<string, any>;
    const [text, mediaItems] = await Promise.all([
      this.withEnding(post, config, channel),
      this.withWatermark(post.id, media, config, channel.photoUrl),
    ]);
    if (text === (post.text ?? '') && mediaItems === media) return undefined;

    await this.revisions.createManagedPostRevision(
      this.prisma,
      post,
      'before_update',
      actorUserId,
    );
    const updatedAt = new Date();
    const { count } = await this.prisma.telegramManagedPost.updateMany({
      where: { ...where, updatedAt: post.updatedAt },
      data: {
        text,
        ...(mediaItems !== media && {
          mediaItems: mediaItems,
          imageUrls: mediaItems
            .filter(({ kind }) => kind === 'PHOTO')
            .map(({ url }) => url),
        }),
        updatedAt,
      },
    });
    return count ? updatedAt : undefined;
  }

  private async withEnding(
    post: Pick<TelegramManagedPost, 'telegramChannelId' | 'text'>,
    config: Record<string, any>,
    channel: Parameters<typeof channelPostEnding>[1],
  ) {
    const text = post.text ?? '';
    const ending = await normalizeChannelAvatarEmojiAlt(
      this.prisma,
      channelPostEnding(config.ending, channel),
    );
    const candidates = closingTelegramLinks(text);
    const own = candidates.length
      ? await this.prisma.telegramInviteLink.findMany({
          where: {
            telegramChannelId: post.telegramChannelId,
            url: { in: candidates },
          },
          select: { url: true },
        })
      : [];
    return applyChannelEnding(
      text,
      ending,
      own.map(({ url }) => url),
    );
  }

  /** The same array when nothing had to change. */
  private async withWatermark(
    postId: string,
    media: TelegramPostMediaItem[],
    config: Record<string, any>,
    photoUrl: string | null,
  ) {
    const needs = ({ kind, url }: TelegramPostMediaItem) =>
      kind === 'PHOTO' && !isPreparedImage(url);
    if (config.useChannelAvatarInMedia !== true || !media.some(needs))
      return media;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        Promise.all(
          media.map(
            async (item): Promise<TelegramPostMediaItem> =>
              needs(item)
                ? {
                    ...item,
                    mimeType: 'image/jpeg',
                    url: await this.images.renderBotWatermark(
                      item.url,
                      photoUrl,
                      {
                        size: Number(config.channelAvatarWatermarkSize) || 12,
                        opacity:
                          Number(config.channelAvatarWatermarkOpacity) || 100,
                        x: Number(config.channelAvatarWatermarkX ?? 100),
                        y: Number(config.channelAvatarWatermarkY ?? 100),
                        glass: config.channelAvatarWatermarkGlass !== false,
                        look: config.channelAvatarWatermarkLook,
                      },
                    ),
                  }
                : item,
          ),
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('watermark timed out')),
            WATERMARK_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error) {
      this.logger.warn(
        `Post ${postId} keeps its photo without the channel watermark: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return media;
    } finally {
      clearTimeout(timer);
    }
  }
}

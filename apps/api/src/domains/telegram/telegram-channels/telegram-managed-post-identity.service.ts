import { TelegramManagedPostIdentityReconcileService } from './telegram-managed-post-identity-reconcile.service';
import {
  normalizeManagedPostMarkup,
  normalizeTelegramPlainText,
} from './telegram-managed-post-identity-text';
import { Injectable } from '@nestjs/common';
import {
  TelegramManagedPostIdVerificationStatus,
  TelegramManagedPostLinkSource,
  TelegramManagedPostOrigin,
  TelegramManagedPostRemoteStatus,
  TelegramManagedPostStatus,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import {
  extractInternalPostLinkIds,
  extractSynchronizedTelegramPostLinkIds,
  replaceInternalPostLinks,
  replaceSynchronizedTelegramPostLinks,
} from '@api/telegram/shared/imports/internal-post-links';
import { telegramHtmlToManagedMarkup } from '@api/telegram/shared/markup/telegram-markup';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import {
  MANAGED_POST_DEPENDENT_REPAIR_PENDING_NOTE,
  managedPostIdentityReadyWhere,
} from '../../operations/scheduled-tasks/due-work-predicates';
import { publishedIdentityMatches } from './managed-post-identity-sequences';
import type { NativeScheduleEvidence } from './managed-post-missed-native-schedule';
import { selectPublishedIdentityMatch } from './managed-post-identity-match';
import { telegramPostsBadRequest } from './telegram-posts.errors';

export type ManagedPostIdentityMessage = {
  id: string;
  text: string;
  date: string | null;
  hasMedia: boolean;
  groupedId: string | null;
  html?: string;
};

export type IdentityHistory = Partial<NativeScheduleEvidence> & {
  published: ManagedPostIdentityMessage[];
  recentPublished: ManagedPostIdentityMessage[];
};

export type IdentityCandidate = {
  text: string | null;
  imageCount: number;
  publishMode: string | null;
  scheduledAt: Date | null;
  origin?: TelegramManagedPostOrigin;
};

type ManagedPostIdentityReconcileSummary = {
  checked: number;
  verified: number;
  corrected: number;
  manualMismatch: number;
  missing: number;
  skipped: number;
};

@Injectable()
export class TelegramManagedPostIdentityService {
  readonly dependentRepairPendingNote =
    MANAGED_POST_DEPENDENT_REPAIR_PENDING_NOTE;

  constructor(private readonly prisma?: PrismaService) {}

  normalizedPlainText(value: string) {
    return normalizeManagedPostMarkup(value);
  }

  findPublishedIdentity(
    post: IdentityCandidate,
    recentPublished: ManagedPostIdentityMessage[],
    ownSlot = false,
    claimed?: ReadonlySet<string>,
  ) {
    return selectPublishedIdentityMatch(
      publishedIdentityMatches(post, recentPublished),
      post.scheduledAt,
      ownSlot,
      claimed,
    );
  }

  primaryMessageId(messageIds: string[], imageCount: number) {
    if (!messageIds.length) return null;
    if (imageCount > 1) {
      return messageIds[Math.min(imageCount - 1, messageIds.length - 1)];
    }
    return messageIds[0];
  }

  findLegacyPublishedIdentity(
    post: { title: string; text: string | null; publishMode: string | null },
    recentPublished: ManagedPostIdentityMessage[],
  ) {
    const normalizeSearch = (value: string) =>
      value
        .toLowerCase()
        .replace(/^\s*\d+(?:[.)]\d+)*(?:[.)])?\s*/g, '')
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const normalizedTitle = normalizeSearch(post.title);
    const titleClue =
      normalizedTitle &&
      normalizedTitle !== 'pinned' &&
      (normalizedTitle.split(' ').length >= 2 || normalizedTitle.length >= 8)
        ? normalizedTitle
        : null;
    const normalizedLocal = this.normalizedPlainText(post.text || '');
    const byExactText = normalizedLocal
      ? recentPublished.find(
          (message) =>
            normalizeTelegramPlainText(message.text || '') === normalizedLocal,
        )
      : null;
    const byTitle = titleClue
      ? recentPublished.find((message) =>
          normalizeSearch(message.text || '').includes(titleClue),
        )
      : null;
    const matched = byExactText ?? byTitle ?? null;
    if (!matched) return null;
    const previousMedia =
      post.publishMode === 'IMAGES_THEN_TEXT'
        ? recentPublished.find(
            (candidate) =>
              candidate.hasMedia &&
              candidate.date === matched.date &&
              Number(candidate.id) < Number(matched.id),
          )
        : null;
    return {
      messageIds: [previousMedia?.id, matched.id].filter((id): id is string =>
        Boolean(id),
      ),
      matchedMessage: matched,
      remoteText: telegramHtmlToManagedMarkup(matched.html || ''),
    };
  }

  async resolveInternalLinks(params: {
    workspaceId: string;
    currentPostId: string;
    text: string;
    currentScheduleAt?: Date;
  }) {
    if (!this.prisma) throw new Error('Prisma is required for link resolution');
    const targetIds = extractInternalPostLinkIds(params.text);
    const synchronizedTargetIds = extractSynchronizedTelegramPostLinkIds(
      params.text,
    );
    if (!targetIds.length && !synchronizedTargetIds.length) return params.text;
    if (targetIds.includes(params.currentPostId)) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_NOT_EDITABLE',
        'Cannot publish post because it contains an internal link to itself.',
      );
    }
    const targets = targetIds.length
      ? await this.prisma.telegramManagedPost.findMany({
          where: { workspaceId: params.workspaceId, id: { in: targetIds } },
          select: {
            id: true,
            title: true,
            status: true,
            telegramRemoteStatus: true,
            lastError: true,
            scheduledAt: true,
            imageUrls: true,
            mediaItems: true,
            telegramMessageIds: true,
            telegramIdVerificationStatus: true,
            telegramChannel: { select: { telegramChatId: true } },
          },
        })
      : [];
    const synchronizedTargets = synchronizedTargetIds.length
      ? await this.prisma.telegramPost.findMany({
          where: {
            workspaceId: params.workspaceId,
            id: { in: synchronizedTargetIds },
          },
          select: {
            id: true,
            telegramMessageId: true,
            telegramChannel: { select: { telegramChatId: true } },
          },
        })
      : [];
    const synchronizedUrls = new Map<string, string>();
    for (const target of synchronizedTargets) {
      const url = buildStableTelegramPostUrl({
        telegramChatId: target.telegramChannel.telegramChatId,
        messageId: target.telegramMessageId,
      });
      if (url) synchronizedUrls.set(target.id, url);
    }
    const unresolvedSynchronizedIds = synchronizedTargetIds.filter(
      (targetId) => !synchronizedUrls.has(targetId),
    );
    if (unresolvedSynchronizedIds.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_FAILED',
        `Cannot publish post because some synchronized Telegram post links are unresolved: ${unresolvedSynchronizedIds.join(', ')}.`,
        { unresolvedCount: unresolvedSynchronizedIds.length },
      );
    }
    const byId = new Map(targets.map((target) => [target.id, target]));
    const errors = targetIds.flatMap((targetId) => {
      const target = byId.get(targetId);
      if (!target) return [`${targetId}: post was not found`];
      if (
        params.currentScheduleAt &&
        target.status === TelegramManagedPostStatus.SCHEDULED &&
        target.telegramRemoteStatus ===
          TelegramManagedPostRemoteStatus.SCHEDULED &&
        target.telegramIdVerificationStatus !==
          TelegramManagedPostIdVerificationStatus.MISSING
      ) {
        return !target.scheduledAt ||
          target.scheduledAt.getTime() >= params.currentScheduleAt.getTime()
          ? [
              `"${target.title}" (${target.id}) must be scheduled before the post that links to it`,
            ]
          : [];
      }
      const publishedAndVerified =
        target.status === TelegramManagedPostStatus.PUBLISHED &&
        target.telegramIdVerificationStatus ===
          TelegramManagedPostIdVerificationStatus.VERIFIED &&
        target.telegramRemoteStatus ===
          TelegramManagedPostRemoteStatus.PUBLISHED;
      if (!publishedAndVerified) {
        return [
          `"${target.title}" (${target.id}) is not published or has a broken Telegram link`,
        ];
      }
      const primaryId = this.primaryMessageId(
        target.telegramMessageIds,
        normalizeTelegramPostMediaItems(target.mediaItems, target.imageUrls)
          .length,
      );
      return primaryId &&
        buildStableTelegramPostUrl({
          telegramChatId: target.telegramChannel.telegramChatId,
          messageId: primaryId,
        })
        ? []
        : [
            'Target channel has no stable Telegram channel ID. Sync or re-import the channel.',
          ];
    });
    if (errors.length) {
      throw telegramPostsBadRequest(
        'TELEGRAM_POST_PUBLISH_FAILED',
        `Cannot publish post because some internal post links are unresolved: ${errors.join('; ')}.`,
        { unresolvedCount: errors.length },
      );
    }
    const urls = new Map<string, string>();
    for (const target of targets) {
      if (
        target.status !== TelegramManagedPostStatus.PUBLISHED ||
        target.telegramIdVerificationStatus !==
          TelegramManagedPostIdVerificationStatus.VERIFIED
      ) {
        continue;
      }
      const primaryId = this.primaryMessageId(
        target.telegramMessageIds,
        normalizeTelegramPostMediaItems(target.mediaItems, target.imageUrls)
          .length,
      );
      const url = primaryId
        ? buildStableTelegramPostUrl({
            telegramChatId: target.telegramChannel.telegramChatId,
            messageId: primaryId,
          })
        : null;
      if (url) urls.set(target.id, url);
    }
    const rendered = replaceInternalPostLinks(
      replaceSynchronizedTelegramPostLinks(params.text, synchronizedUrls),
      urls,
    );
    return params.currentScheduleAt
      ? rendered.replace(/\[([^\]\n]+)\]\(tg-post:[a-zA-Z0-9_-]+\)/g, '$1')
      : rendered;
  }

  async updateIdentityIfUnchanged(
    post: {
      id: string;
      telegramLinkSource: TelegramManagedPostLinkSource;
      telegramMessageIds: string[];
      telegramScheduledMessageIds: string[];
    },
    data: Record<string, unknown>,
    targetDelegate?: unknown,
  ) {
    if (!this.prisma) return false;
    const delegate = (targetDelegate ??
      this.prisma.telegramManagedPost) as unknown as {
      updateMany?: (
        args: Record<string, unknown>,
      ) => Promise<{ count: number }>;
      update: (args: Record<string, unknown>) => Promise<unknown>;
    };
    if (delegate.updateMany) {
      const result = await delegate.updateMany({
        where: {
          id: post.id,
          telegramLinkSource: post.telegramLinkSource,
          telegramMessageIds: { equals: post.telegramMessageIds },
          telegramScheduledMessageIds: {
            equals: post.telegramScheduledMessageIds,
          },
        },
        data,
      });
      return result.count === 1;
    }
    await delegate.update({ where: { id: post.id }, data });
    return true;
  }

  async repairDependants(params: {
    workspaceId: string;
    channelId: string;
    targetPostId: string;
    publishedAt: Date;
    reschedule: (post: {
      id: string;
      scheduledAt: Date;
      publishMode: string | null;
    }) => Promise<unknown>;
  }) {
    if (!this.prisma) throw new Error('Prisma is required for repair');
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.telegramManagedPost.findMany({
        where: {
          workspaceId: params.workspaceId,
          telegramChannelId: params.channelId,
          status: TelegramManagedPostStatus.SCHEDULED,
          scheduledAt: { gt: params.publishedAt },
          text: { contains: `tg-post:${params.targetPostId}` },
        },
        select: { id: true, text: true, scheduledAt: true, publishMode: true },
        orderBy: { id: 'asc' },
        take: 100,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const post of page) {
        if (
          post.scheduledAt &&
          extractInternalPostLinkIds(post.text || '').includes(
            params.targetPostId,
          )
        ) {
          await params.reschedule({
            id: post.id,
            scheduledAt: post.scheduledAt,
            publishMode: post.publishMode,
          });
        }
      }
      if (page.length < 100) break;
      cursor = page[page.length - 1].id;
    }
  }

  async pendingWorkspaceIds() {
    if (!this.prisma) return [];
    const rows = await this.prisma.telegramManagedPost.findMany({
      where: {
        ...managedPostIdentityReadyWhere(new Date()),
      },
      select: { workspaceId: true, telegramIdLastCheckedAt: true },
      orderBy: [{ telegramIdLastCheckedAt: 'asc' }, { workspaceId: 'asc' }],
      take: 500,
    });
    return [...new Set(rows.map((row) => row.workspaceId))];
  }

  async reconcilePendingWorkspaces(
    reconcileWorkspace: (
      workspaceId: string,
    ) => Promise<ManagedPostIdentityReconcileSummary>,
  ) {
    const total = { checked: 0, verified: 0, missing: 0 };
    for (const workspaceId of await this.pendingWorkspaceIds()) {
      const result = await reconcileWorkspace(workspaceId);
      total.checked += result.checked;
      total.verified += result.verified;
      total.missing += result.missing;
    }
    return total;
  }

  async reconcilePublishedChannel(
    reconcilePage: () => Promise<ManagedPostIdentityReconcileSummary>,
  ) {
    const total = {
      checked: 0,
      verified: 0,
      corrected: 0,
      manualMismatch: 0,
      missing: 0,
      skipped: 0,
    };
    for (;;) {
      const page = await reconcilePage();
      for (const key of Object.keys(total) as Array<keyof typeof total>) {
        total[key] += page[key];
      }
      if (page.checked < 100 || page.skipped === page.checked) return total;
    }
  }

  async reconcile(
    params: Parameters<
      TelegramManagedPostIdentityReconcileService['reconcile']
    >[0],
  ) {
    return new TelegramManagedPostIdentityReconcileService(
      this.prisma,
      this,
    ).reconcile(params);
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { readTelegramInviteState } from '@api/telegram/shared/invites/telegram-invite-page.service';
import { normalizeTelegramInviteLink } from '@telegram-system/shared/telegram-invite-link';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  OperationsNotificationPermissionService,
  operationsNotificationMemberSelect,
} from '../../operations/notifications/operations-notification-permission.service';
import { OperationsNotificationPublisherService } from '../../operations/notifications/operations-notification-publisher.service';
import { OperationsNotificationStoreService } from '../../operations/notifications/operations-notification-store.service';
import { organicManagedPostWhere } from './telegram-managed-draft-editorial';
import {
  channelPostEnding,
  closingTelegramLinks,
} from './telegram-managed-post-ending';

const DAY_MS = 24 * 60 * 60_000;
/** Posts further away are looked at by a later daily pass. */
const POSTS_AHEAD_MS = 3 * DAY_MS;
const POST_LIMIT = 1000;
const PASS_BUDGET_MS = 60_000;

/**
 * Once a day opens the invite links that close ordinary posts, those of the
 * channel ending and of the posts about to go out, and warns the owner about
 * the ones Telegram no longer accepts. It only reads and warns: no link is
 * created or replaced, and no post waits for it.
 */
@Injectable()
export class TelegramEndingLinkCheckService {
  private readonly logger = new Logger(TelegramEndingLinkCheckService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: OperationsNotificationStoreService,
    private readonly publisher: OperationsNotificationPublisherService,
    private readonly permissions: OperationsNotificationPermissionService,
  ) {}

  /** Never throws: the daily sync that runs it must not fail because of it. */
  async checkWorkspace(workspaceId: string, now = new Date()) {
    const result = { checked: 0, dead: 0 };
    try {
      const deadline = Date.now() + PASS_BUDGET_MS;
      const states = new Map<string, 'ALIVE' | 'DEAD' | 'UNKNOWN'>();
      for (const channel of await this.channels(workspaceId, now)) {
        for (const [url, posts] of channel.links) {
          if (Date.now() > deadline) return result;
          let state = states.get(url);
          if (!state) {
            state = await inviteState(url);
            states.set(url, state);
            result.checked += 1;
          }
          if (state !== 'DEAD') continue;
          result.dead += 1;
          await this.warn(workspaceId, channel, url, posts, now);
        }
      }
    } catch (error) {
      this.logger.warn(
        `Ending link check failed: ${sanitizeOperationalError(error)}`,
      );
    }
    return result;
  }

  /** Each channel with its closing invite links and the coming posts that carry them. */
  private async channels(workspaceId: string, now: Date) {
    const [channels, posts] = await Promise.all([
      this.prisma.telegramChannel.findMany({
        where: {
          workspaceId,
          isActive: true,
          archivedAt: null,
          aiPostingSettings: { isNot: null },
        },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          title: true,
          username: true,
          description: true,
          inviteLink: true,
          defaultInviteLink: { select: { url: true, isRevoked: true } },
          publicInviteLink: { select: { url: true, isRevoked: true } },
          presentationIcon: true,
          aiPostingSettings: { select: { configuration: true } },
        },
      }),
      this.prisma.telegramManagedPost.findMany({
        where: {
          ...organicManagedPostWhere({ workspaceId }),
          origin: 'SYSTEM',
          status: 'SCHEDULED',
          scheduledAt: {
            gt: now,
            lte: new Date(now.getTime() + POSTS_AHEAD_MS),
          },
        },
        orderBy: { scheduledAt: 'asc' },
        take: POST_LIMIT,
        select: { telegramChannelId: true, text: true },
      }),
    ]);
    return channels.map((channel) => {
      const configuration = channel.aiPostingSettings?.configuration as {
        ending?: unknown;
      } | null;
      const links = new Map<string, number>();
      for (const url of invites(
        channelPostEnding(configuration?.ending, channel),
      ))
        links.set(url, 0);
      for (const post of posts)
        if (post.telegramChannelId === channel.id)
          for (const url of invites(post.text ?? ''))
            links.set(url, (links.get(url) ?? 0) + 1);
      return { id: channel.id, title: channel.title, links };
    });
  }

  private async warn(
    workspaceId: string,
    channel: { id: string; title: string },
    url: string,
    posts: number,
    now: Date,
  ) {
    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId, isHidden: false, role: 'owner' },
      select: operationsNotificationMemberSelect,
    });
    // One warning a week for as long as the link stays dead.
    const week = Math.floor(now.getTime() / (7 * DAY_MS));
    const created = await this.store.insertMany(
      this.prisma,
      members
        .filter(
          (member) =>
            this.permissions.canReceive(member) &&
            this.permissions.has(member, 'channels.view'),
        )
        .map((member) => ({
          workspaceId,
          recipientMemberId: member.id,
          type: 'CRM_PLACEMENT_FAILURE',
          priority: 'HIGH',
          sourceKey: `channel:${channel.id}:ending-link:${url.split('+').pop()}:${week}`,
          copyKey: 'telegram.publication.ending_link_dead',
          title: `Ссылка в концовке не работает: ${channel.title}`,
          body: `Telegram больше не открывает ссылку ${url}, на неё нельзя подписаться.${
            posts
              ? ` Она стоит в ближайших запланированных постах (${posts}).`
              : ''
          } Выберите рабочую ссылку канала и обновите посты.`,
          metadata: { telegramChannelId: channel.id, posts },
          requiredPermissionKey: 'channels.view',
          targetUrl: `/telegram-posts/${channel.id}/calendar`,
          publishedAt: new Date(),
        })),
    );
    await this.publisher.publish(created.map((row) => row.id));
  }
}

const invites = (text: string) =>
  new Set(
    closingTelegramLinks(text)
      .map(normalizeTelegramInviteLink)
      .filter((url): url is string => Boolean(url)),
  );

/** A dead verdict is read twice, so one odd answer warns nobody. */
async function inviteState(url: string) {
  const hash = url.split('+').pop()!;
  const state = await readTelegramInviteState(hash);
  return state === 'DEAD' ? readTelegramInviteState(hash) : state;
}

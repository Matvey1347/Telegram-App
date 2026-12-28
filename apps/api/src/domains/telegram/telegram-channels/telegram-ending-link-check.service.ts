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
import { ORGANIC_MANAGED_POST } from './telegram-managed-draft-editorial';
import {
  channelPostEnding,
  closingTelegramLinks,
} from './telegram-managed-post-ending';

const DAY_MS = 24 * 60 * 60_000;
/** Posts further away are looked at by a later daily pass. */
const POSTS_AHEAD_MS = 3 * DAY_MS;
const POST_LIMIT = 1000;
const CHANNEL_LIMIT = 500;
const PASS_BUDGET_MS = 60_000;

/**
 * With each full channel sync, opens the invite links that close ordinary posts, those of the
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

  /** Never throws: the full sync that runs it must not fail because of it. */
  async checkWorkspace(workspaceId: string, now = new Date()) {
    const result = { checked: 0, dead: 0 };
    try {
      const deadline = Date.now() + PASS_BUDGET_MS;
      const channels = await this.channels(workspaceId, now);
      const links = [
        ...new Set(channels.flatMap(({ links }) => [...links.keys()])),
      ];
      // Each day starts elsewhere, so a pass cut short leaves out other links.
      const start = Math.floor(now.getTime() / DAY_MS) % (links.length || 1);
      const suspects: string[] = [];
      for (const url of [...links.slice(start), ...links.slice(0, start)]) {
        if (Date.now() > deadline) {
          this.logger.warn(
            `Ending link check read ${result.checked} of ${links.length} links in time`,
          );
          break;
        }
        if ((await inviteState(url)) === 'DEAD') suspects.push(url);
        result.checked += 1;
      }
      // Telegram may answer everyone from this address alike; that proves nothing.
      if (suspects.length >= 3 && suspects.length === result.checked) {
        this.logger.warn('Every ending link looks dead; nobody is warned');
        return result;
      }
      // Read again at the end of the pass, so one odd answer warns nobody.
      const dead = new Set<string>();
      for (const url of suspects)
        if (Date.now() <= deadline && (await inviteState(url)) === 'DEAD')
          dead.add(url);
      result.dead = dead.size;
      if (dead.size) await this.warn(workspaceId, channels, dead, now);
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
        take: CHANNEL_LIMIT,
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
          ...ORGANIC_MANAGED_POST,
          workspaceId,
          botAdLink: { is: null },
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
    channels: Array<{ id: string; title: string; links: Map<string, number> }>,
    dead: ReadonlySet<string>,
    now: Date,
  ) {
    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId, isHidden: false, role: 'owner' },
      select: operationsNotificationMemberSelect,
    });
    const recipients = members.filter(
      (member) =>
        this.permissions.canReceive(member) &&
        this.permissions.has(member, 'channels.view'),
    );
    // At most one warning in a calendar week while the link stays dead.
    const week = Math.floor(now.getTime() / (7 * DAY_MS));
    const warnings = channels.flatMap((channel) =>
      [...channel.links]
        .filter(([url]) => dead.has(url))
        .map(([url, posts]) => ({ channel, url, posts })),
    );
    const created = await this.store.insertMany(
      this.prisma,
      recipients.flatMap((member) =>
        warnings.map(({ channel, url, posts }) => ({
          workspaceId,
          recipientMemberId: member.id,
          type: 'CRM_PLACEMENT_FAILURE' as const,
          priority: 'HIGH' as const,
          sourceKey: `channel:${channel.id}:ending-link:${inviteHash(url)}:${week}`,
          copyKey: 'telegram.publication.ending_link_dead',
          title: `Ссылка в конце постов не работает: ${channel.title}`,
          body: `Telegram больше не открывает ссылку ${url}. ${
            posts
              ? `Она стоит в запланированных постах на ближайшие три дня (${posts}).`
              : 'Она стоит в концовке канала.'
          } Замените её рабочей и обновите посты.`,
          metadata: { telegramChannelId: channel.id, posts },
          requiredPermissionKey: 'channels.view',
          targetUrl: `/telegram-posts/${channel.id}/calendar`,
          publishedAt: new Date(),
        })),
      ),
    );
    await this.publisher.publish(created.map((row) => row.id));
  }
}

const inviteHash = (url: string) => url.split('+').pop()!;
const inviteState = (url: string) => readTelegramInviteState(inviteHash(url));

const invites = (text: string) =>
  new Set(
    closingTelegramLinks(text)
      .map(normalizeTelegramInviteLink)
      .filter((url): url is string => Boolean(url)),
  );

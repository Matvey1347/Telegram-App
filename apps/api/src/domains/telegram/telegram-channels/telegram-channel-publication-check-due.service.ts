import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { type Prisma, TelegramManagedPostStatus } from '@prisma/client';
import type { PublicationConfirmationDestination } from '@telegram-system/shared';
import { createHash } from 'node:crypto';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramBotApiError } from '../../../telegram/shared/bot/telegram-bot-api.client';
import { ChannelReminderDeliveryService } from '../../operations/notifications/channel-reminder-delivery.service';
import { publicationCheckMessages } from '../../operations/notifications/publication-check-message';
import {
  publicationNotificationChannel,
  publicationNotificationChannelSelect,
  publicationNotificationHtml,
} from '../../operations/notifications/publication-notification-message';
import {
  utcDateKey,
  zonedDateTimeToUtc,
} from '../telegram-ad-sales/domain/timezone';
import { morningAfter } from './telegram-channel-reminders-due.service';
import {
  activePublicationChannels,
  CHANNEL_REMINDERS_TASK_KEY,
} from './telegram-channel-reminders.service';

const DAY = 86_400_000;
/** A failed report is retried hourly instead of on every scheduler wake. */
export const PUBLICATION_CHECK_RETRY_MS = 60 * 60_000;
// Armed only while the selected route can actually receive the report.
const routed = {
  OR: [
    {
      publicationCheckDestination: 'TELEGRAM_GROUP',
      telegramNotificationChatId: { not: null },
    },
    {
      publicationCheckDestination: 'TELEGRAM_PRIVATE',
      telegramNotificationUserChatId: { not: null },
    },
  ],
} satisfies Prisma.WorkspaceWhereInput;
const NOT_PUBLISHED = [
  TelegramManagedPostStatus.SCHEDULED,
  TelegramManagedPostStatus.PUBLISHING,
  TelegramManagedPostStatus.FAILED,
];

type DueWorkspace = {
  id: string;
  timezone: string | null;
  publicationCheckDestination: PublicationConfirmationDestination;
  publicationNotificationExcludedChannelIds: string[];
  publicationCheckSentKeys: string[];
};

/**
 * Once a day reports, per channel, how many posts planned for the previous
 * local day were published. It only reads stored post states: it never calls
 * Telegram for the check and never touches publication claims or delivery.
 */
@Injectable()
export class TelegramChannelPublicationCheckDueService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => ChannelReminderDeliveryService))
    private readonly delivery: ChannelReminderDeliveryService,
  ) {}

  async nextDueAt() {
    const row = await this.prisma.workspace.findFirst({
      where: { ...routed, publicationCheckDueAt: { not: null } },
      orderBy: { publicationCheckDueAt: 'asc' },
      select: { publicationCheckDueAt: true },
    });
    return row?.publicationCheckDueAt ?? null;
  }

  async processDueActions(now = new Date()) {
    const workspaces = await this.prisma.workspace.findMany({
      where: { ...routed, publicationCheckDueAt: { lte: now } },
      orderBy: [{ publicationCheckDueAt: 'asc' }, { id: 'asc' }],
      take: 30,
      select: {
        id: true,
        timezone: true,
        publicationCheckDestination: true,
        publicationCheckDueAt: true,
        publicationCheckSentKeys: true,
        publicationNotificationExcludedChannelIds: true,
      },
    });
    let sent = 0;
    let rejected = 0;
    let failure: Error | undefined;
    for (const workspace of workspaces) {
      const timezone = workspace.timezone || 'UTC';
      const today = utcDateKey(now, timezone);
      // Only the run that read this due instant may move it.
      const where = {
        id: workspace.id,
        publicationCheckDueAt: workspace.publicationCheckDueAt,
      };
      try {
        sent += await this.report(workspace, today, timezone);
        await this.prisma.workspace.updateMany({
          where,
          data: { publicationCheckDueAt: morningAfter(today, timezone) },
        });
      } catch (error) {
        // Telegram definitely refused the group (bot removed, chat gone):
        // an hourly retry cannot help, so wait for the next daily occurrence.
        const refused =
          error instanceof TelegramBotApiError &&
          error.confirmedRejection &&
          error.errorCode !== 429;
        if (refused) rejected += 1;
        else
          failure ??=
            error instanceof Error
              ? error
              : new Error('Daily publication check delivery failed');
        await this.prisma.workspace
          .updateMany({
            where,
            data: {
              publicationCheckDueAt: refused
                ? morningAfter(today, timezone)
                : new Date(now.getTime() + PUBLICATION_CHECK_RETRY_MS),
            },
          })
          .catch(() => undefined);
      }
    }
    if (workspaces.length)
      notifyScheduledTaskDueWorkChanged(CHANNEL_REMINDERS_TASK_KEY);
    if (failure) throw failure;
    return { processed: workspaces.length, sent, rejected };
  }

  private async report(
    workspace: DueWorkspace,
    today: string,
    timezone: string,
  ) {
    const date = new Date(Date.parse(today + 'T00:00:00Z') - DAY)
      .toISOString()
      .slice(0, 10);
    const member = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId: workspace.id, role: 'owner', isHidden: false },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    const channels = member
      ? await this.prisma.telegramChannel.findMany({
          where: {
            workspaceId: workspace.id,
            ...activePublicationChannels,
            id: { notIn: workspace.publicationNotificationExcludedChannelIds },
          },
          orderBy: [{ title: 'asc' }, { id: 'asc' }],
          select: publicationNotificationChannelSelect,
        })
      : [];
    if (!member || !channels.length) return 0;
    const day = {
      gte: zonedDateTimeToUtc(date, '00:00', timezone),
      lt: zonedDateTimeToUtc(today, '00:00', timezone),
    };
    // One grouped read for every channel of the workspace.
    const counts = await this.prisma.telegramManagedPost.groupBy({
      by: ['telegramChannelId', 'status'],
      where: {
        workspaceId: workspace.id,
        telegramChannelId: { in: channels.map(({ id }) => id) },
        OR: [
          { status: TelegramManagedPostStatus.PUBLISHED, publishedAt: day },
          { status: { in: NOT_PUBLISHED }, scheduledAt: day },
        ],
      },
      _count: { _all: true },
    });
    const totals = new Map<string, { published: number; planned: number }>();
    for (const { telegramChannelId, status, _count } of counts) {
      const total = totals.get(telegramChannelId) ?? {
        published: 0,
        planned: 0,
      };
      total.planned += _count._all;
      if (status === TelegramManagedPostStatus.PUBLISHED)
        total.published += _count._all;
      totals.set(telegramChannelId, total);
    }
    const rows = channels.flatMap((channel) => {
      const total = totals.get(channel.id);
      return total
        ? [{ ...publicationNotificationChannel(channel), ...total }]
        : [];
    });
    let sent = 0;
    for (const { channelIds, lines } of publicationCheckMessages(date, rows)) {
      const hash = createHash('sha256')
        .update(channelIds.join(','))
        .digest('hex')
        .slice(0, 16);
      const receipt = `${date}:${hash}`;
      if (workspace.publicationCheckSentKeys.includes(receipt)) continue;
      const delivered = await this.delivery.deliver({
        workspaceId: workspace.id,
        memberId: member.id,
        sourceKey: `publication-check:${receipt}`,
        title: lines[0].text,
        body: lines
          .slice(1)
          .map(({ text }) => text)
          .join('\n'),
        telegramHtml: publicationNotificationHtml(lines),
        destination:
          workspace.publicationCheckDestination === 'TELEGRAM_PRIVATE'
            ? 'TELEGRAM_PRIVATE'
            : 'TELEGRAM_GROUP',
      });
      if (!delivered) continue;
      sent += 1;
      // Keep only receipts of the reported date so a retry skips sent batches.
      await this.prisma.$executeRaw`
        UPDATE "Workspace"
        SET "publicationCheckSentKeys" = ARRAY(
          SELECT DISTINCT value
          FROM unnest("publicationCheckSentKeys" || ARRAY[${receipt}]::text[]) AS item(value)
          WHERE left(value, 10) = ${date}
        )
        WHERE id = ${workspace.id}
      `;
    }
    return sent;
  }
}

import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { nexeloqIconHtml } from '@api/telegram/shared/bot/nexeloq-icon-html';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import {
  TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
  TELEGRAM_SYSTEM_BOT_SOURCE_ID,
} from '@api/telegram/shared/imports/telegram-source-access.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { sendWithScheduledConfirmationClaim } from '../telegram-system-bot/scheduled-confirmation-claim';
import { TelegramSystemBotNotificationsService } from '../telegram-system-bot/telegram-system-bot-notifications.service';
import { escapeSystemBotHtml } from '../telegram-system-bot/telegram-system-bot-post-preview';
import {
  ADVERTISE_SYSTEM_GROUP_KEY,
  MUTUAL_PROMOTION_SYSTEM_GROUP_KEY,
} from './telegram-channels.internal';

const reportSelect = {
  id: true,
  workspaceId: true,
  title: true,
  organicBotPublicationReportDueAt: true,
  organicBotPublicationReportAttempts: true,
  organicBotPublicationAcceptedSlot: true,
  telegramMessageIds: true,
  telegramMessageUrls: true,
  telegramChannel: {
    select: { title: true, organicBotPublicationNotificationsEnabled: true },
  },
  group: { select: { systemKey: true } },
  _count: { select: { adSalePlacements: true } },
  mutualPromotionDelivery: { select: { id: true } },
  botAdLink: { select: { id: true } },
  sendOperations: {
    orderBy: { ordinal: 'asc' },
    select: {
      status: true,
      sourceType: true,
      sourceId: true,
      messageIds: true,
      telegramPublishedAt: true,
    },
  },
} satisfies Prisma.TelegramManagedPostSelect;

type Report = Prisma.TelegramManagedPostGetPayload<{
  select: typeof reportSelect;
}>;
const retryDelayMs = 5 * 60_000;

@Injectable()
export class TelegramOrganicBotPublicationReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modules: ModuleRef,
  ) {}

  async processDue(now = new Date()) {
    const reports = await this.prisma.telegramManagedPost.findMany({
      where: { organicBotPublicationReportDueAt: { lte: now } },
      orderBy: { organicBotPublicationReportDueAt: 'asc' },
      take: 20,
      select: reportSelect,
    });
    let sent = 0;
    let failed = 0;
    const stopAt = Date.now() + 25_000;
    for (const report of reports) {
      if (Date.now() >= stopAt) break;
      try {
        const text = await this.message(report);
        const bot =
          text &&
          (await this.modules.resolve(
            TelegramSystemBotNotificationsService,
            undefined,
            { strict: false },
          ));
        const attempt = report.organicBotPublicationReportAttempts + 1;
        await sendWithScheduledConfirmationClaim(
          // Consume due work before sending. A crash or lost response after
          // this claim is ambiguous and must never cause a duplicate send.
          async () =>
            (await this.prisma.$executeRaw`
            UPDATE "TelegramManagedPost"
            SET "organicBotPublicationReportDueAt" = NULL,
                "organicBotPublicationReportAttempts" = ${attempt}
            WHERE id = ${report.id} AND "workspaceId" = ${report.workspaceId}
              AND "organicBotPublicationReportDueAt" = ${report.organicBotPublicationReportDueAt}
              AND "organicBotPublicationReportAttempts" = ${attempt - 1}
          `) === 1,
          async (_at, error) => {
            if (!error || attempt >= 3) return;
            if (error instanceof TelegramBotApiError && error.errorCode !== 429)
              return;
            const retryAfter =
              error instanceof TelegramBotApiError
                ? (error.retryAfterSeconds ?? 0)
                : 0;
            const nextDueAt = new Date(
              Date.now() + Math.max(retryDelayMs, retryAfter * 1000),
            );
            await this.prisma.$executeRaw`
              UPDATE "TelegramManagedPost" SET "organicBotPublicationReportDueAt" = ${nextDueAt}
              WHERE id = ${report.id} AND "workspaceId" = ${report.workspaceId}
                AND "organicBotPublicationReportDueAt" IS NULL
                AND "organicBotPublicationReportAttempts" = ${attempt}
            `;
          },
          async () => {
            if (!bot || !text) return { status: 'SKIPPED' };
            const result = await bot.sendToWorkspace(
              report.workspaceId,
              text,
              'HTML',
            );
            if (result.status === 'SENT') sent++;
            else failed++;
            return result;
          },
        );
      } catch {
        failed++;
      }
    }
    return { selected: reports.length, sent, failed };
  }

  private async message(report: Report) {
    const { sendOperations, telegramMessageIds } = report;
    const publishedAt = sendOperations[0]?.telegramPublishedAt;
    if (
      !report.telegramChannel.organicBotPublicationNotificationsEnabled ||
      report._count.adSalePlacements ||
      report.mutualPromotionDelivery ||
      report.botAdLink ||
      report.group?.systemKey === ADVERTISE_SYSTEM_GROUP_KEY ||
      report.group?.systemKey === MUTUAL_PROMOTION_SYSTEM_GROUP_KEY ||
      !publishedAt ||
      sendOperations.some(
        ({ status, sourceType }) => status !== 'ACKED' || sourceType !== 'BOT',
      ) ||
      sendOperations.flatMap(({ messageIds }) => messageIds).join(',') !==
        telegramMessageIds.join(',')
    )
      return null;

    // Direct VP uses JSON links and can outlive a change of editor group.
    const plan = await this.prisma.crossPromotionPlan.findFirst({
      where: {
        workspaceId: report.workspaceId,
        placementPostIds: { array_contains: [{ managedPostId: report.id }] },
      },
      select: { id: true },
    });
    if (plan) return null;
    const sourceIds = [
      ...new Set(sendOperations.map(({ sourceId }) => sourceId)),
    ];
    const bots = await this.prisma.telegramBotIntegration.findMany({
      where: { workspaceId: report.workspaceId, id: { in: sourceIds } },
      select: { id: true, label: true },
    });
    const label = (id: string) => {
      if (id === TELEGRAM_SYSTEM_BOT_SOURCE_ID) return 'System Bot';
      if (id === TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID)
        return 'Production System Bot';
      return bots.find((bot) => bot.id === id)?.label ?? id;
    };
    const senderLabels = sourceIds.map(label).join(', ').slice(0, 500);
    const postUrl = report.telegramMessageUrls[0];
    return [
      `${nexeloqIconHtml('successful')} Опубліковано · ${escapeSystemBotHtml(report.telegramChannel.title.slice(0, 200))}`,
      escapeSystemBotHtml(report.title.slice(0, 200)),
      `${nexeloqIconHtml('schedule')} Заплановано: ${report.organicBotPublicationAcceptedSlot?.toISOString() ?? 'без розкладу'}`,
      `${nexeloqIconHtml('clock')} Опубліковано: ${publishedAt.toISOString()}`,
      `${nexeloqIconHtml('bot')} Транспорт: Bot API (${escapeSystemBotHtml(senderLabels)})`,
      postUrl && `${nexeloqIconHtml('link')} ${escapeSystemBotHtml(postUrl)}`,
    ]
      .filter(Boolean)
      .join('\n');
  }
}

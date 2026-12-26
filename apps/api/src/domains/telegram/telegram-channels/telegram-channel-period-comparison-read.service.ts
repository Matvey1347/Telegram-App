import { Injectable, NotFoundException } from '@nestjs/common';
import type { TelegramChannelPeriodComparison } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { comparisonRanges } from '../../operations/dashboard/dashboard-comparison-period';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import {
  comparePeriods,
  type PeriodInput,
} from './telegram-channel-period-comparison';

@Injectable()
export class TelegramChannelPeriodComparisonReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: TelegramChannelsSupportService,
  ) {}

  async compare(
    userId: string,
    channelId: string,
    input: { dateFrom?: string; dateTo?: string },
    now = new Date(),
  ): Promise<TelegramChannelPeriodComparison> {
    const workspaceId = await this.support.workspace(userId);
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId, isActive: true },
      select: { id: true },
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');
    const [current, previous] = comparisonRanges(input, now);
    const [currentInput, previousInput] = await Promise.all([
      this.load(workspaceId, channelId, current),
      this.load(workspaceId, channelId, previous),
    ]);
    return comparePeriods(currentInput, previousInput);
  }

  private async load(
    workspaceId: string,
    channelId: string,
    range: { from: Date; to: Date },
  ): Promise<PeriodInput> {
    const snapshotWhere = {
      workspaceId,
      telegramChannelId: channelId,
      subscribersCount: { not: null },
      collectedAt: { gte: range.from, lte: range.to },
    };
    const [reach, first, last, members] = await Promise.all([
      this.prisma.telegramChannelDailyReach.findMany({
        where: { telegramChannelId: channelId, date: { gte: range.from, lte: range.to } },
        select: {
          postsCount: true, posts24h: true, views24h: true,
          posts48h: true, views48h: true, posts72h: true, views72h: true,
        },
      }),
      this.prisma.telegramChannelAudienceSnapshot.findFirst({
        where: snapshotWhere,
        orderBy: { collectedAt: 'asc' },
        select: { id: true, subscribersCount: true },
      }),
      this.prisma.telegramChannelAudienceSnapshot.findFirst({
        where: snapshotWhere,
        orderBy: { collectedAt: 'desc' },
        select: { id: true, subscribersCount: true },
      }),
      this.prisma.telegramInviteLinkMember.findMany({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          OR: [
            { joinedAt: { gte: range.from, lte: range.to } },
            { leftAt: { gte: range.from, lte: range.to } },
          ],
        },
        select: {
          joinedAt: true,
          leftAt: true,
          inviteLink: { select: { adCampaignId: true } },
        },
        take: 50_000,
      }),
    ]);
    const subscribersStart = first?.subscribersCount ?? null;
    const subscribersEnd = last?.subscribersCount ?? null;
    return {
      from: range.from,
      to: range.to,
      reachRows: reach,
      // A single snapshot is not a change: both edges must be distinct points.
      subscribersStart: first && last && first.id !== last.id ? subscribersStart : null,
      subscribersEnd: first && last && first.id !== last.id ? subscribersEnd : null,
      members: members.map((member) => ({
        joinedAt: member.joinedAt,
        leftAt: member.leftAt,
        purchase: member.inviteLink?.adCampaignId != null,
      })),
    };
  }
}

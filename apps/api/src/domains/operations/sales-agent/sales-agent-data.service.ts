import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  channelAdLoad,
  loadDays,
  type SalesPlacement,
} from './sales-agent-load';
import {
  type ChannelHistory,
  HISTORY_DAYS,
  LOAD_DAYS,
  type SalesSnapshot,
  type UnpaidDeal,
} from './sales-agent-report';

const DAY = 86_400_000;
/** A channel without its own limit takes one ad a day; 999 is how the page stores «no limit». */
const DEFAULT_ADS_PER_DAY = 1;
const NO_LIMIT = 999;
/** Ask about money shortly before the ad and for two weeks after it. */
const PAYMENT_AHEAD = 3;
const PAYMENT_BEHIND = 14;
const LIVE = ['RESERVED', 'SCHEDULED', 'PUBLISHED', 'COMPLETED'] as const;
const OUT: readonly string[] = ['PUBLISHED', 'COMPLETED'];

const clientSelect = {
  advertiserName: true,
  advertiserNameSnapshot: true,
  advertiser: { select: { displayName: true } },
} satisfies Prisma.TelegramAdSaleSelect;
type Client = Prisma.TelegramAdSaleGetPayload<{ select: typeof clientSelect }>;
const clientName = (sale: Client) =>
  sale.advertiser?.displayName ||
  sale.advertiserNameSnapshot ||
  sale.advertiserName;

/** One look at ads, payments and past clients. It only reads. */
@Injectable()
export class SalesAgentDataService {
  constructor(private readonly prisma: PrismaService) {}

  async snapshot(workspaceId: string, now: Date): Promise<SalesSnapshot> {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const [{ timezone }, channels, placements, unpaid] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: { timezone: true },
      }),
      this.prisma.telegramChannel.findMany({
        where: {
          workspaceId,
          isActive: true,
          adProducts: { some: { isActive: true } },
        },
        select: {
          id: true,
          title: true,
          adSchedulePolicy: { select: { maxAdsPerDay: true } },
        },
      }),
      this.prisma.telegramAdSalePlacement.findMany({
        where: {
          workspaceId,
          status: { in: [...LIVE] },
          scheduledAt: { gte: ago(HISTORY_DAYS), lt: ago(-LOAD_DAYS - 1) },
          // An ad sold on somebody else's channel takes no place on ours.
          sale: { externalChannelOwner: null, status: { not: 'CANCELLED' } },
        },
        orderBy: { scheduledAt: 'desc' },
        select: {
          telegramChannelId: true,
          scheduledAt: true,
          status: true,
          sale: { select: clientSelect },
        },
      }),
      this.unpaid(workspaceId, ago(PAYMENT_BEHIND), ago(-PAYMENT_AHEAD)),
    ]);
    const ads = placements.map(
      (row): SalesPlacement => ({
        channelId: row.telegramChannelId,
        client: clientName(row.sale),
        scheduledAt: row.scheduledAt,
        published: OUT.includes(row.status),
      }),
    );
    return {
      now,
      timezone,
      loads: channelAdLoad(
        channels.map(({ id, title, adSchedulePolicy }) => ({
          id,
          title,
          maxAdsPerDay:
            adSchedulePolicy && adSchedulePolicy.maxAdsPerDay < NO_LIMIT
              ? adSchedulePolicy.maxAdsPerDay
              : DEFAULT_ADS_PER_DAY,
        })),
        ads,
        loadDays(now, LOAD_DAYS, timezone),
        timezone,
      ),
      unpaid: unpaid.sort(
        (a, b) =>
          Math.abs(a.at.getTime() - now.getTime()) -
          Math.abs(b.at.getTime() - now.getTime()),
      ),
      history: channelHistory(
        ads.filter(
          ({ published, scheduledAt }) => published && scheduledAt < now,
        ),
      ),
    };
  }

  /** Marketplaces pay by their own rules and leads are paid in parts, so only direct deals are asked. */
  private async unpaid(
    workspaceId: string,
    from: Date,
    to: Date,
  ): Promise<UnpaidDeal[]> {
    const sales = await this.prisma.telegramAdSale.findMany({
      where: {
        workspaceId,
        dealKind: 'PLACEMENT',
        origin: { in: ['DIRECT', 'REPEAT'] },
        financeSkipped: false,
        externalChannelOwner: null,
        status: { notIn: ['DRAFT', 'CANCELLED'] },
        placements: {
          some: {
            status: { in: [...LIVE] },
            scheduledAt: { gte: from, lt: to },
          },
        },
        // One recorded payment settles a placement deal, as on the sales page.
        payments: {
          none: { status: 'ACTIVE', transaction: { is: { deletedAt: null } } },
        },
      },
      select: {
        ...clientSelect,
        placements: {
          where: { status: { in: [...LIVE] } },
          orderBy: { scheduledAt: 'asc' },
          select: { scheduledAt: true, agreedPrice: true, currency: true },
        },
      },
    });
    return sales.flatMap((sale) => {
      const amounts = new Map<string, number>();
      for (const { agreedPrice, currency } of sale.placements)
        amounts.set(
          currency,
          (amounts.get(currency) ?? 0) + Number(agreedPrice),
        );
      const due = [...amounts]
        .map(([currency, amount]) => ({ currency, amount }))
        .filter(({ amount }) => amount > 0);
      const first = sale.placements[0];
      return due.length && first
        ? [{ client: clientName(sale), amounts: due, at: first.scheduledAt }]
        : [];
    });
  }
}

/** `ads` come newest first. */
function channelHistory(ads: SalesPlacement[]): ChannelHistory[] {
  const channels = new Map<string, ChannelHistory>();
  for (const { channelId, client, scheduledAt } of ads) {
    const known = channels.get(channelId) ?? { channelId, ads: 0, clients: [] };
    known.ads++;
    if (!known.clients.some(({ name }) => name === client))
      known.clients.push({ name: client, at: scheduledAt });
    channels.set(channelId, known);
  }
  return [...channels.values()];
}

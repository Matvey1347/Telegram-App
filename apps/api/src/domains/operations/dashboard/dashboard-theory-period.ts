import { ServiceUnavailableException } from '@nestjs/common';
import type { DashboardPostcardEvidence } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { buildCampaignFunnel } from '../../growth/campaign-funnel';
import {
  comparisonInstantRange,
  type ComparisonRange,
} from './dashboard-comparison-period';
import { dashboardWallClock } from './dashboard-ad-sale-recognition';
import { isDashboardChannelExpenseTransaction } from './dashboard-financial-metrics';
import { valueDashboardTransactions } from './dashboard-transaction-valuation';

export async function theoryPeriodReport(
  prisma: PrismaService,
  conversion: CurrencyConversionService,
  workspaceId: string,
  currency: string,
  timezone: string,
  range: ComparisonRange,
  now: Date,
  evidence: DashboardPostcardEvidence,
  canReadFinance: boolean,
) {
  const postcards = evidence.channels.filter((channel) => channel.isPostcard);
  const total = (key: 'vpViews' | 'vpRequests' | 'vpLeft') => {
    if (!postcards.length || postcards.some((channel) => channel[key] == null))
      return null;
    return postcards.reduce((sum, channel) => sum + (channel[key] ?? 0), 0);
  };
  // Existing VP views are lifetime counts, not views accrued in this period.
  const observedViews = total('vpViews');
  const views: number | null = null;
  const leads = total('vpRequests'),
    left = total('vpLeft');
  let cost: number | null = null;
  let costReason = canReadFinance ? 'no_expenses' : 'no_access';
  if (canReadFinance && postcards.length) {
    const calendarNow = dashboardWallClock(now, timezone);
    const bounded = {
      from: range.from,
      to: range.to < calendarNow ? range.to : calendarNow,
    };
    const { from, to } = comparisonInstantRange(bounded, timezone, now);
    if (from <= to) {
      const transactions = await prisma.transaction.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          type: 'expense',
          date: { gte: from, lte: to },
          mutualPromotionParticipant: {
            workspaceId,
            telegramChannelId: { in: postcards.map(({ id }) => id) },
          },
        },
        select: {
          id: true,
          date: true,
          amount: true,
          currency: true,
          amountInPrimaryCurrency: true,
          type: true,
          category: true,
          categoryRef: { select: { key: true, name: true } },
          mutualPromotionParticipantId: true,
        },
      });
      try {
        const valued = await valueDashboardTransactions({
          transactions: transactions.filter(
            isDashboardChannelExpenseTransaction,
          ),
          primaryCurrency: currency,
          workspaceId,
          conversionService: conversion,
        });
        if (valued.length)
          cost = valued.reduce(
            (sum, row) => sum + Number(row.amountInPrimaryCurrency),
            0,
          );
      } catch (error) {
        if (!(error instanceof ServiceUnavailableException)) throw error;
        costReason = 'exchange_rate_unavailable';
      }
    }
  }
  const funnel = (requests: number | null) =>
    buildCampaignFunnel({ cost, views, requests, subscribers: null })
      .costPerRequest;
  const costPerView = funnel(views);
  return {
    views,
    leads,
    left,
    viewsReason:
      observedViews == null ? 'no_observation' : 'period_views_unavailable',
    leadsReason: leads == null ? 'no_observation' : null,
    leftReason: left == null ? 'no_observation' : null,
    cost,
    currency,
    costReason: cost == null ? costReason : null,
    costPerLead: funnel(leads),
    costPerView,
    costPerThousandViews: costPerView == null ? null : costPerView * 1000,
  };
}

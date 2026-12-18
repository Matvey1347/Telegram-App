import { Injectable } from '@nestjs/common';
import {
  BotBillingProviderMode,
  BotBillingInterval,
  BotSubscriptionStatus,
  Prisma,
} from '@prisma/client';
import type { BotBillingAnalyticsView } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';

type SubscriptionMetric = {
  botIntegrationId: string;
  telegramBotUserId: string;
  status: BotSubscriptionStatus;
  source: 'STRIPE' | 'TELEGRAM_STARS' | 'MANUAL' | 'GIFT';
  currency: string | null;
  interval: BotBillingInterval | null;
  amountMinor: number | null;
  currentPeriodEnd: Date | null;
  providerSubscription: { mode: BotBillingProviderMode } | null;
};

@Injectable()
export class BotBillingAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  calculate(
    registeredUsers: number,
    subscriptions: Omit<SubscriptionMetric, 'botIntegrationId'>[],
    now = new Date(),
  ): BotBillingAnalyticsView {
    const liveSubscriptions = subscriptions.filter(
      (item) => item.providerSubscription?.mode !== BotBillingProviderMode.TEST,
    );
    const active = liveSubscriptions.filter(
      (item) =>
        item.status === BotSubscriptionStatus.ACTIVE ||
        (item.status === BotSubscriptionStatus.CANCELED &&
          item.currentPeriodEnd &&
          item.currentPeriodEnd > now),
    );
    const paidSubscriptions = active.filter(
      (item) => item.source === 'STRIPE' || item.source === 'TELEGRAM_STARS',
    );
    const grantedSubscriptions = active.filter(
      (item) => item.source === 'MANUAL' || item.source === 'GIFT',
    );
    const paidUsers = new Set(
      paidSubscriptions.map((item) => item.telegramBotUserId),
    );
    const grantedUsers = new Set(
      grantedSubscriptions.map((item) => item.telegramBotUserId),
    );
    const mrr = Object.entries(
      paidSubscriptions.reduce<Record<string, number>>((totals, item) => {
        if (item.currency && item.amountMinor) {
          totals[item.currency] =
            (totals[item.currency] || 0) +
            (item.interval === 'YEAR'
              ? item.amountMinor / 12
              : item.amountMinor);
        }
        return totals;
      }, {}),
    ).map(([currency, amountMinor]) => ({
      currency,
      amountMinor: Math.round(amountMinor),
    }));

    return {
      registeredUsers,
      activeSubscriptions: active.length,
      freeUsers: Math.max(
        0,
        registeredUsers - new Set([...paidUsers, ...grantedUsers]).size,
      ),
      paidUsers: paidUsers.size,
      grantedUsers: grantedUsers.size,
      canceled: liveSubscriptions.filter(
        (item) => item.status === BotSubscriptionStatus.CANCELED,
      ).length,
      failedPayments: liveSubscriptions.filter(
        (item) => item.status === BotSubscriptionStatus.PAST_DUE,
      ).length,
      monthly: active.filter((item) => item.interval === 'MONTH').length,
      yearly: active.filter((item) => item.interval === 'YEAR').length,
      mrr,
      collectedRevenue: [],
    };
  }

  async aiUsage(workspaceId: string, botIntegrationId: string) {
    const periodStart = this.aiUsagePeriodStart();
    const where = {
      ...this.aiUsageScope(workspaceId, botIntegrationId, periodStart),
      provider: 'OPENAI',
    } satisfies Prisma.AiUsageEventWhereInput;
    const [summary, models, users] = await Promise.all([
      this.prisma.aiUsageEvent.aggregate({
        where,
        _count: { _all: true, estimatedCostMicros: true },
        _sum: {
          inputTokens: true,
          cachedInputTokens: true,
          outputTokens: true,
          estimatedCostMicros: true,
        },
      }),
      this.prisma.aiUsageEvent.groupBy({
        by: ['model'],
        where,
        _count: { _all: true },
        _sum: {
          inputTokens: true,
          outputTokens: true,
          estimatedCostMicros: true,
        },
        orderBy: { _sum: { estimatedCostMicros: 'desc' } },
      }),
      this.prisma.aiUsageEvent.groupBy({
        by: ['telegramBotUserId'],
        where: { ...where, telegramBotUserId: { not: null } },
        _count: { _all: true },
        _sum: { estimatedCostMicros: true },
        orderBy: { _sum: { estimatedCostMicros: 'desc' } },
        take: 100,
      }),
    ]);
    const latest =
      summary._count._all === 0
        ? await this.prisma.aiUsageEvent.findFirst({
            where: { ...where, createdAt: { lt: periodStart } },
            orderBy: { createdAt: 'desc' },
            select: { createdAt: true },
          })
        : null;
    const userIds = users.flatMap((row) =>
      row.telegramBotUserId ? [row.telegramBotUserId] : [],
    );
    const identities = userIds.length
      ? await this.prisma.telegramBotUser.findMany({
          where: { id: { in: userIds }, workspaceId, botIntegrationId },
          select: {
            id: true,
            telegramUserId: true,
            username: true,
            firstName: true,
            billingSubscriptions: {
              where: {
                workspaceId,
                botIntegrationId,
                AND: [
                  {
                    OR: [
                      { status: BotSubscriptionStatus.ACTIVE },
                      {
                        status: BotSubscriptionStatus.CANCELED,
                        currentPeriodEnd: { gt: new Date() },
                      },
                    ],
                  },
                ],
              },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 1,
              select: { plan: { select: { name: true } } },
            },
          },
        })
      : [];
    const identityById = new Map(identities.map((user) => [user.id, user]));
    return {
      periodStart: periodStart.toISOString(),
      lastRecordedAt: latest?.createdAt.toISOString() ?? null,
      requests: summary._count._all,
      inputTokens: summary._sum.inputTokens || 0,
      cachedInputTokens: summary._sum.cachedInputTokens || 0,
      outputTokens: summary._sum.outputTokens || 0,
      estimatedCostMicros: summary._sum.estimatedCostMicros || 0,
      unpricedRequests:
        summary._count._all - summary._count.estimatedCostMicros,
      byModel: models.map((row) => ({
        model: row.model,
        requests: row._count._all,
        inputTokens: row._sum.inputTokens || 0,
        outputTokens: row._sum.outputTokens || 0,
        estimatedCostMicros: row._sum.estimatedCostMicros ?? null,
      })),
      byUser: users.flatMap((row) => {
        const identity = row.telegramBotUserId
          ? identityById.get(row.telegramBotUserId)
          : null;
        return identity
          ? [
              {
                telegramBotUserId: identity.id,
                telegramUserId: identity.telegramUserId,
                username: identity.username,
                firstName: identity.firstName,
                planName:
                  identity.billingSubscriptions?.[0]?.plan?.name ?? null,
                requests: row._count._all,
                estimatedCostMicros: row._sum.estimatedCostMicros ?? null,
              },
            ]
          : [];
      }),
    };
  }

  async aiUsageForUsers(
    workspaceId: string,
    botIntegrationId: string,
    runtimeId: string | undefined,
    userIds: string[],
  ) {
    if (!runtimeId || !userIds.length) return new Map();
    const rows = await this.prisma.aiUsageEvent.groupBy({
      by: ['telegramBotUserId'],
      where: {
        ...this.aiUsageScope(
          workspaceId,
          botIntegrationId,
          this.aiUsagePeriodStart(),
          runtimeId,
        ),
        telegramBotUserId: { in: userIds },
      },
      _count: { _all: true, estimatedCostMicros: true },
      _sum: { estimatedCostMicros: true },
    });
    return new Map(
      rows.map((row) => [
        row.telegramBotUserId,
        {
          requests: row._count._all,
          estimatedCostMicros: row._sum.estimatedCostMicros,
          unpricedRequests: row._count._all - row._count.estimatedCostMicros,
        },
      ]),
    );
  }

  private aiUsagePeriodStart() {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }

  private aiUsageScope(
    workspaceId: string,
    botIntegrationId: string,
    periodStart: Date,
    runtimeId?: string,
  ): Prisma.AiUsageEventWhereInput {
    return {
      createdAt: { gte: periodStart },
      status: { not: 'PENDING' },
      AND: [
        {
          OR: [
            { workspaceId, botIntegrationId },
            {
              workspaceId,
              botIntegrationId: null,
              profile: {
                is: { botIntegrationId, botIntegration: { workspaceId } },
              },
            },
            {
              workspaceId: null,
              OR: [{ botIntegrationId }, { botIntegrationId: null }],
              profile: {
                is: { botIntegrationId, botIntegration: { workspaceId } },
              },
            },
          ],
        },
      ],
      ...(runtimeId && {
        OR: [
          { runtimeInstanceId: runtimeId },
          // Older assistant receipts omitted the runtime but kept the owned profile.
          {
            runtimeInstanceId: null,
            profile: {
              is: {
                botIntegrationId,
                telegramUser: { runtimeInstanceId: runtimeId },
              },
            },
          },
        ],
      }),
    };
  }

  async summariesForRuntimes(workspaceId: string, runtimeIds: string[]) {
    const summaries = new Map<
      string,
      Pick<
        BotBillingAnalyticsView,
        | 'registeredUsers'
        | 'paidUsers'
        | 'activeSubscriptions'
        | 'failedPayments'
      > & { activeUsers: number; activePaidUsers: number }
    >();
    if (!runtimeIds.length) return summaries;

    const [users, activeUsers, subscriptionMetrics] = await Promise.all([
      this.prisma.telegramBotUser.groupBy({
        by: ['runtimeInstanceId'],
        where: { workspaceId, runtimeInstanceId: { in: runtimeIds } },
        _count: { _all: true },
      }),
      this.prisma.telegramBotUser.groupBy({
        by: ['runtimeInstanceId'],
        where: {
          workspaceId,
          runtimeInstanceId: { in: runtimeIds },
          lastInteractionAt: { gte: new Date(Date.now() - 30 * 86_400_000) },
        },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<
        Array<{
          runtimeInstanceId: string;
          activeSubscriptions: number;
          paidUsers: number;
          activePaidUsers: number;
          failedPayments: number;
        }>
      >(Prisma.sql`
        SELECT
          bot_user."runtimeInstanceId" AS "runtimeInstanceId",
          COUNT(*) FILTER (WHERE
            provider_subscription."mode" IS DISTINCT FROM 'TEST'
            AND subscription."source" IN ('STRIPE', 'TELEGRAM_STARS')
            AND (
              subscription."status" = 'ACTIVE'
              OR (
                subscription."status" = 'CANCELED'
                AND subscription."currentPeriodEnd" > NOW()
              )
            )
          )::int AS "activeSubscriptions",
          COUNT(DISTINCT subscription."telegramBotUserId") FILTER (WHERE
            provider_subscription."mode" = 'LIVE'
            AND subscription."source" IN ('STRIPE', 'TELEGRAM_STARS')
            AND subscription."status" IN ('ACTIVE', 'CANCELED')
            AND subscription."currentPeriodEnd" > NOW()
            AND (subscription."checkoutExpiresAt" IS NULL OR subscription."confirmedPaidThrough" > NOW())
          )::int AS "paidUsers",
          COUNT(DISTINCT subscription."telegramBotUserId") FILTER (WHERE
            provider_subscription."mode" = 'LIVE'
            AND subscription."source" IN ('STRIPE', 'TELEGRAM_STARS')
            AND subscription."status" IN ('ACTIVE', 'CANCELED')
            AND subscription."currentPeriodEnd" > NOW()
            AND (subscription."checkoutExpiresAt" IS NULL OR subscription."confirmedPaidThrough" > NOW())
            AND bot_user."lastInteractionAt" >= NOW() - INTERVAL '30 days'
          )::int AS "activePaidUsers",
          COUNT(*) FILTER (WHERE
            provider_subscription."mode" IS DISTINCT FROM 'TEST'
            AND subscription."status" = 'PAST_DUE'
          )::int AS "failedPayments"
        FROM "BotSubscription" AS subscription
        INNER JOIN "TelegramBotUser" AS bot_user
          ON bot_user."id" = subscription."telegramBotUserId"
        LEFT JOIN "BotProviderSubscription" AS provider_subscription
          ON provider_subscription."subscriptionId" = subscription."id"
        WHERE subscription."workspaceId" = ${workspaceId}
          AND bot_user."runtimeInstanceId" IN (${Prisma.join(runtimeIds)})
        GROUP BY bot_user."runtimeInstanceId"
      `),
    ]);
    const usersByBot = new Map(
      users.map((row) => [row.runtimeInstanceId, row._count._all]),
    );
    const activityByBot = new Map(
      activeUsers.map((row) => [row.runtimeInstanceId, row._count._all]),
    );
    const metricsByBot = new Map(
      subscriptionMetrics.map((row) => [row.runtimeInstanceId, row]),
    );
    for (const runtimeId of runtimeIds) {
      const metrics = metricsByBot.get(runtimeId);
      summaries.set(runtimeId, {
        registeredUsers: usersByBot.get(runtimeId) || 0,
        activeUsers: activityByBot.get(runtimeId) || 0,
        activePaidUsers: metrics?.activePaidUsers || 0,
        paidUsers: metrics?.paidUsers || 0,
        activeSubscriptions: metrics?.activeSubscriptions || 0,
        failedPayments: metrics?.failedPayments || 0,
      });
    }
    return summaries;
  }
}

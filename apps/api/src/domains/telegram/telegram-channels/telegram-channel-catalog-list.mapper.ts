import type { Prisma } from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID } from '@api/telegram/shared/imports/telegram-source-access.service';
import {
  buildChannelSourceHealth,
  channelSourceEvidenceSelect,
} from './channel-source-health';
import { observedPendingJoinRequests } from './telegram-channel-pending-join-requests';
import type { TelegramChannelFinancialReadService } from './telegram-channel-financial-read.service';
import type { TelegramChannelBookingReadService } from './telegram-channel-booking-read.service';
import type { TelegramChannelAudienceTrendReadService } from './telegram-channel-audience-trend-read.service';
import type { TelegramChannelTrafficAttributionService } from './telegram-channel-traffic-attribution.service';
import type { TelegramChannelSchemaCompatibilityService } from './telegram-channel-schema-compatibility.service';

type MapValue<T> = T extends Map<unknown, infer V> ? V : never;
type Resolved<T> = Awaited<T>;

/** Relations read for every channel card of the catalog list (one query). */
export function catalogChannelListInclude(workspaceId: string) {
  return {
    ...channelSourceEvidenceSelect(workspaceId),
    presentationIcon: true,
    publicationScheduleAssignment: {
      select: { id: true },
    },
    assignedMember: WorkspaceService.assignedMemberInclude,
    createdByUser: WorkspaceService.createdByUserInclude,
    adAnalyses: {
      orderBy: { analyzedAt: 'desc' },
      take: 1,
      include: {
        assignedMember: WorkspaceService.assignedMemberInclude,
      },
    },
    _count: { select: { adAnalyses: true } },
    adminLinks: {
      select: {
        id: true,
        telegramUserAccountIntegrationId: true,
      },
    },
    sourceAccesses: {
      select: {
        id: true,
        sourceId: true,
        sourceType: true,
        canPostMessages: true,
        lastCheckedAt: true,
      },
    },
    audienceSnapshots: {
      orderBy: { collectedAt: 'desc' },
      take: 1,
      select: {
        collectedAt: true,
        subscribersCount: true,
        activeSubscribersEstimate: true,
        viewRate: true,
        avgViewsAdjusted: true,
        avgReactionsAdjusted: true,
        dataQuality: true,
        dataQualityReason: true,
        hasExternalTrafficAnomaly: true,
        hasSubscriberBasePollution: true,
        postsWindow: true,
      },
    },
  } as const satisfies Prisma.TelegramChannelInclude;
}

export type CatalogChannelListRow = Prisma.TelegramChannelGetPayload<{
  include: ReturnType<typeof catalogChannelListInclude>;
}>;

/** Per-channel enrichment already loaded in bulk by the list use case. */
export type CatalogChannelListExtras = {
  audienceTrend:
    | MapValue<
        Resolved<
          ReturnType<
            TelegramChannelAudienceTrendReadService['summariesForChannels']
          >
        >
      >
    | undefined;
  financialSummary:
    | MapValue<
        Resolved<
          ReturnType<
            TelegramChannelFinancialReadService['buildChannelFinancialSummaryPreview']
          >
        >
      >
    | undefined;
  trafficAttribution:
    | MapValue<
        Resolved<
          ReturnType<
            TelegramChannelTrafficAttributionService['summariesForChannels']
          >
        >
      >
    | undefined;
  bookingSummary:
    | MapValue<
        Resolved<
          ReturnType<TelegramChannelBookingReadService['summariesForChannels']>
        >
      >
    | undefined;
  timePosts:
    | MapValue<
        Resolved<
          ReturnType<
            TelegramChannelSchemaCompatibilityService['timePostsByChannelIds']
          >
        >
      >
    | undefined;
  systemBotUsername: string | null | undefined;
};

/** Pure transformation of one loaded channel row into its list card. */
export function mapCatalogChannelListItem(
  channel: CatalogChannelListRow,
  extras: CatalogChannelListExtras,
) {
  const {
    sourceAccesses,
    audienceSnapshots,
    adAnalyses,
    _count,
    presentationIcon,
    publicationScheduleAssignment,
    syncSourceStates,
    statsSnapshots,
    ...channelData
  } = channel;
  const audienceTrendPreview = extras.audienceTrend;
  const snapshot = audienceSnapshots[0];
  const systemBotAccess = sourceAccesses.find(
    (source) =>
      source.sourceType === 'BOT' &&
      source.sourceId === TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
  );
  const reactionRate =
    snapshot?.avgViewsAdjusted != null && snapshot.avgViewsAdjusted > 0
      ? ((snapshot.avgReactionsAdjusted ?? 0) / snapshot.avgViewsAdjusted) * 100
      : null;
  const audience = {
    subscribersCount:
      snapshot?.subscribersCount ?? channel.currentSubscribersCount ?? null,
    activeSubscribersEstimate: snapshot?.activeSubscribersEstimate ?? null,
    paidActiveSubscribersEstimate: snapshot?.activeSubscribersEstimate ?? null,
    avgViewsAdjusted: snapshot?.avgViewsAdjusted ?? null,
    viewRate: snapshot?.viewRate ?? null,
    reactionRate,
    dataQuality: snapshot?.dataQuality ?? null,
    dataQualityReason: snapshot?.dataQualityReason ?? null,
    dataQualityWarning: null,
    rawViewRate: null,
    subscriberBaseQuality: null,
    hasExternalTrafficAnomaly: snapshot?.hasExternalTrafficAnomaly ?? false,
    hasSubscriberBasePollution: snapshot?.hasSubscriberBasePollution ?? false,
    postsWindow: snapshot?.postsWindow ?? channel.activeSubscribersWindow,
  };
  const financialSummary = extras.financialSummary ?? {
    acquisitionCost: 0,
    totalSpend: 0,
    totalAdSpend: 0,
    campaignsCount: 0,
    totalJoinedSubscribers: 0,
    avgCpa: null,
    activeSubscribersEstimate: audience.activeSubscribersEstimate,
    paidActiveSubscribersEstimate: audience.paidActiveSubscribersEstimate ?? 0,
    activeCpa: null,
    avgActiveRate: null,
    avgRetention7d: null,
    dataQuality: audience.dataQuality,
    dataQualityReason: audience.dataQualityReason,
    dataQualityWarning: null,
    hasExternalTrafficAnomaly: audience.hasExternalTrafficAnomaly,
    hasSubscriberBasePollution: audience.hasSubscriberBasePollution,
    kpiStatus: 'unknown' as const,
    kpiLabel: '-',
  };
  const trafficAttribution = extras.trafficAttribution;
  const channelTrafficAttribution = trafficAttribution
    ? {
        ...trafficAttribution,
        // The compact card and its source totals must describe the same
        // rolling period. Do not substitute a lifetime first-observed
        // comparison here: channels older than 30 days would otherwise
        // show their entire history.
        observedAudience: audienceTrendPreview?.trend ?? null,
      }
    : null;

  return {
    ...channelData,
    sourceHealth: buildChannelSourceHealth({
      ...channel,
      syncSourceStates,
      statsSnapshots,
      audienceSnapshots,
    }),
    presentationIconPresentation: iconToResolvedEmoji(presentationIcon),
    timePosts: extras.timePosts ?? [],
    preview: {
      audience,
      audienceTrend: audienceTrendPreview?.trend ?? null,
      hasPublicationSchedule: Boolean(publicationScheduleAssignment),
      sourcesCount: sourceAccesses.length || channel.adminLinks.length,
      canPostMessages: sourceAccesses.some((source) => source.canPostMessages),
      systemBotConnection: {
        connected: Boolean(systemBotAccess?.canPostMessages),
        status: systemBotAccess
          ? systemBotAccess.canPostMessages
            ? ('CONNECTED' as const)
            : ('NOT_CONNECTED' as const)
          : ('UNVERIFIED' as const),
        botUsername: extras.systemBotUsername?.replace(/^@/, '') ?? null,
        lastCheckedAt: systemBotAccess?.lastCheckedAt?.toISOString() ?? null,
        requiredPermission: 'POST_MESSAGES' as const,
      },
      adAnalysis: {
        latest: adAnalyses[0] ?? null,
        historyCount: _count.adAnalyses,
        metrics: adAnalyses[0]
          ? {
              avgViews: adAnalyses[0].avgViews,
              avgReactions: adAnalyses[0].avgReactions,
              avgForwards: adAnalyses[0].avgForwards,
              postsCount: adAnalyses[0].postsCount,
              cpm: adAnalyses[0].cpm,
            }
          : undefined,
      },
      financialSummary,
      trafficAttribution: channelTrafficAttribution,
      bookingSchedule: extras.bookingSummary ?? {
        futureScheduledTotal: 0,
        draftTotal: 0,
        pendingJoinRequests: observedPendingJoinRequests(channel),
        lastScheduledAt: null,
        nextAvailableDate: null,
        bookedThroughDate: null,
      },
    },
  };
}

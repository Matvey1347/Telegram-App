import { Injectable } from '@nestjs/common';
import { buildCampaignFunnel } from '../campaign-funnel';
import type {
  MutualPromotionFolderExpense,
  MutualPromotionFolderParticipantStats,
} from '@telegram-system/shared';

import { observedRequestPeak } from '../promotion-invite-link-peaks';

type ParticipantForStatistics = {
  role: 'PUBLISHER' | 'PAID';
  subscribersAtStart: number | null;
  subscribersAtEnd: number | null;
  inviteJoinedAtStart: number | null;
  inviteJoinedAtEnd: number | null;
  inviteRequestedAtStart: number | null;
  inviteRequestedAtEnd: number | null;
  baselineCapturedAt: Date | null;
  finalCapturedAt: Date | null;
  currentSubscribersCount?: number | null;
  currentInviteJoinedCount?: number | null;
  currentInviteRequestedCount?: number | null;
  peakRequestedCount?: number | null;
  expense: null | {
    id: string;
    accountId: string;
    amount: unknown;
    currency: string;
    amountInPrimaryCurrency: unknown;
    account: { name: string };
  };
};

@Injectable()
export class MutualPromotionStatisticsService {
  expense(row: ParticipantForStatistics): MutualPromotionFolderExpense | null {
    const expense = row.expense;
    if (!expense) return null;
    return {
      transactionId: expense.id,
      accountId: expense.accountId,
      accountName: expense.account.name,
      amount: Number(expense.amount),
      currency: expense.currency,
      amountInPrimaryCurrency: Number(expense.amountInPrimaryCurrency),
    };
  }

  participant(
    row: ParticipantForStatistics,
    options: { useCurrentCounters?: boolean } = {},
  ): MutualPromotionFolderParticipantStats {
    const inviteJoinedAtEnd =
      row.inviteJoinedAtEnd ??
      (options.useCurrentCounters ? row.currentInviteJoinedCount : null);
    const subscribersAtEnd =
      row.subscribersAtEnd ??
      (options.useCurrentCounters ? row.currentSubscribersCount : null);
    const inviteRequestedAtEnd =
      row.inviteRequestedAtEnd ??
      (options.useCurrentCounters ? row.currentInviteRequestedCount : null);
    const inviteLinkTotalCount =
      row.currentInviteJoinedCount != null &&
      row.currentInviteRequestedCount != null
        ? row.currentInviteJoinedCount + row.currentInviteRequestedCount
        : null;
    const joinedCount =
      row.inviteJoinedAtStart !== null && inviteJoinedAtEnd != null
        ? Math.max(0, inviteJoinedAtEnd - row.inviteJoinedAtStart)
        : null;
    const requestedCount =
      row.inviteRequestedAtStart !== null && inviteRequestedAtEnd != null
        ? Math.max(0, inviteRequestedAtEnd - row.inviteRequestedAtStart)
        : null;
    const acquiredCount =
      joinedCount !== null && requestedCount !== null
        ? joinedCount + requestedCount
        : null;
    // Applications = pending + approved (the campaign definition). Approvals move
    // people from pending to joined, so the change of the sum is the real intake.
    const applicationsCount =
      row.inviteRequestedAtStart !== null &&
      inviteRequestedAtEnd != null &&
      row.inviteJoinedAtStart !== null &&
      inviteJoinedAtEnd != null
        ? Math.max(
            0,
            inviteRequestedAtEnd +
              inviteJoinedAtEnd -
              (row.inviteRequestedAtStart + row.inviteJoinedAtStart),
          )
        : null;
    const audienceDelta =
      row.role === 'PUBLISHER' &&
      row.subscribersAtStart !== null &&
      subscribersAtEnd != null
        ? subscribersAtEnd - row.subscribersAtStart
        : null;
    const unsubscribedCount =
      acquiredCount !== null && audienceDelta !== null
        ? Math.max(0, acquiredCount - audienceDelta)
        : null;
    const retainedCount =
      row.role === 'PUBLISHER' &&
      acquiredCount !== null &&
      audienceDelta !== null
        ? Math.min(acquiredCount, Math.max(0, audienceDelta))
        : null;
    const expense = this.expense(row);
    const inviteBoundariesComplete =
      row.baselineCapturedAt &&
      row.finalCapturedAt &&
      row.inviteJoinedAtStart !== null &&
      row.inviteJoinedAtEnd !== null &&
      row.inviteRequestedAtStart !== null &&
      row.inviteRequestedAtEnd !== null;
    const audienceBoundariesComplete =
      row.subscribersAtStart !== null && row.subscribersAtEnd !== null;
    const currentInviteCountersComplete =
      row.baselineCapturedAt &&
      row.inviteJoinedAtStart !== null &&
      inviteJoinedAtEnd != null &&
      row.inviteRequestedAtStart !== null &&
      inviteRequestedAtEnd != null;
    const currentAudienceCountersComplete =
      row.subscribersAtStart !== null && subscribersAtEnd != null;
    return {
      inviteLinkTotalCount,
      currentJoinedCount: row.currentInviteJoinedCount ?? null,
      currentRequestedCount: row.currentInviteRequestedCount ?? null,
      peakRequestedCount: observedRequestPeak(
        row.peakRequestedCount,
        row.currentInviteRequestedCount ?? null,
      ),
      joinedCount,
      requestedCount,
      acquiredCount,
      unsubscribedCount,
      unsubscribedIsEstimate: unsubscribedCount !== null,
      audienceDelta,
      retainedCount,
      subscriberPrice:
        expense && acquiredCount !== null && acquiredCount > 0
          ? expense.amount / acquiredCount
          : null,
      retainedSubscriberPrice:
        expense && retainedCount !== null && retainedCount > 0
          ? expense.amount / retainedCount
          : null,
      requestPrice: expense
        ? buildCampaignFunnel({
            cost: expense.amount,
            views: null,
            requests: applicationsCount,
            subscribers: retainedCount,
          }).costPerRequest
        : null,
      funnel: buildCampaignFunnel({
        cost: expense?.amount ?? null,
        views: null,
        requests: applicationsCount,
        subscribers:
          retainedCount === null || applicationsCount === null
            ? retainedCount
            : Math.min(retainedCount, applicationsCount),
      }),
      currency: expense?.currency ?? null,
      dataQuality:
        inviteBoundariesComplete &&
        (row.role === 'PAID' || audienceBoundariesComplete)
          ? 'CACHED_BOUNDARIES'
          : options.useCurrentCounters &&
              currentInviteCountersComplete &&
              (row.role === 'PAID' || currentAudienceCountersComplete)
            ? 'CURRENT_COUNTERS'
            : row.baselineCapturedAt || row.finalCapturedAt
              ? 'INCOMPLETE'
              : 'PENDING',
    };
  }
}

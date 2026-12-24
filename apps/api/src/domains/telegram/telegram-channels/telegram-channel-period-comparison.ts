import type {
  TelegramChannelPeriodComparison,
  TelegramChannelPeriodStats,
} from '@telegram-system/shared';
import { averageDailyReach, type DailyReachRow } from './telegram-channel-daily-reach';

const INFLOW_LEAVE_WINDOW_MS = 72 * 3_600_000;

export type PeriodMember = {
  joinedAt: Date;
  leftAt: Date | null;
  /** Joined through an ad-campaign (purchase) invite link. */
  purchase: boolean;
};

export type PeriodInput = {
  from: Date;
  to: Date;
  reachRows: Omit<DailyReachRow, 'date'>[];
  subscribersStart: number | null;
  subscribersEnd: number | null;
  members: PeriodMember[];
};

const within = (value: Date | null, from: Date, to: Date) =>
  !!value && value >= from && value <= to;

const round = (value: number, digits = 1) => {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

export function buildPeriodStats(input: PeriodInput): TelegramChannelPeriodStats {
  const { from, to } = input;
  const reach = averageDailyReach(input.reachRows);
  const joinedPurchase = input.members.filter(
    (member) => member.purchase && within(member.joinedAt, from, to),
  );
  const left = input.members.filter((member) => within(member.leftAt, from, to));
  const inflowLeft = left.filter(
    (member) =>
      member.purchase &&
      within(member.joinedAt, from, to) &&
      member.leftAt!.getTime() - member.joinedAt.getTime() <= INFLOW_LEAVE_WINDOW_MS,
  );
  const change =
    input.subscribersStart != null && input.subscribersEnd != null
      ? input.subscribersEnd - input.subscribersStart
      : null;
  const naturalChange =
    change == null ? null : change - (joinedPurchase.length - inflowLeft.length);
  const roundedReach = {
    avg24h: reach.avg24h == null ? null : round(reach.avg24h, 0),
    avg48h: reach.avg48h == null ? null : round(reach.avg48h, 0),
    avg72h: reach.avg72h == null ? null : round(reach.avg72h, 0),
  };
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    reach: roundedReach,
    subscribers: {
      start: input.subscribersStart,
      end: input.subscribersEnd,
      change,
    },
    hadPurchaseInflow: joinedPurchase.length > 0,
    purchaseJoined: joinedPurchase.length,
    unsubscribed: left.length,
    inflowUnsubscribed: inflowLeft.length,
    naturalUnsubscribed: left.length - inflowLeft.length,
    naturalChange,
    hasData:
      roundedReach.avg24h != null || roundedReach.avg48h != null ||
      roundedReach.avg72h != null || change != null,
  };
}

const percent = (current: number | null, previous: number | null) =>
  current == null || previous == null || previous === 0
    ? null
    : round(((current - previous) / previous) * 100);

const diff = (current: number | null, previous: number | null) =>
  current == null || previous == null ? null : current - previous;

export function comparePeriods(
  current: PeriodInput,
  previous: PeriodInput,
): TelegramChannelPeriodComparison {
  const now = buildPeriodStats(current);
  const before = buildPeriodStats(previous);
  const available = before.hasData;
  return {
    current: now,
    previous: before,
    previousAvailable: available,
    deltas: {
      reach24hPercent: available ? percent(now.reach.avg24h, before.reach.avg24h) : null,
      reach48hPercent: available ? percent(now.reach.avg48h, before.reach.avg48h) : null,
      reach72hPercent: available ? percent(now.reach.avg72h, before.reach.avg72h) : null,
      subscribersChangeDelta: available
        ? diff(now.subscribers.change, before.subscribers.change)
        : null,
      unsubscribedDelta: available ? now.unsubscribed - before.unsubscribed : null,
      naturalUnsubscribedDelta: available
        ? now.naturalUnsubscribed - before.naturalUnsubscribed
        : null,
    },
    retainable: now.naturalChange == null ? null : now.naturalChange >= 0,
  };
}

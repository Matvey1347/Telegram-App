import { BadRequestException } from '@nestjs/common';
import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import { TelegramAdAnalyticsQueryDto } from './dto';
import { decimal, exactSum } from './domain/decimal';
import { zonedDateTimeToUtc } from './domain/timezone';
import { settleSale } from './domain/sale-settlement';

export function resolveAdSalesAnalyticsRange(
  query?: TelegramAdAnalyticsQueryDto,
) {
  const timezone = query?.timezone?.trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format();
  } catch {
    throw new BadRequestException('Invalid analytics timezone');
  }
  const parseDate = (value: string, end: boolean) => {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value))
    )
      return new Date(value);
    if (!end) return zonedDateTimeToUtc(value, '00:00', timezone);
    const tomorrow = new Date(Date.parse(value) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    return new Date(+zonedDateTimeToUtc(tomorrow, '00:00', timezone) - 1);
  };
  const now = new Date();
  const fallbackDays = Math.max(1, Math.min(366, query?.rangeDays ?? 30));
  const fallbackFrom = new Date(
    now.getTime() - (fallbackDays - 1) * 24 * 60 * 60 * 1000,
  );
  const rawFrom =
    query?.dateFrom || query?.from
      ? parseDate(query.dateFrom ?? query.from!, false)
      : fallbackFrom;
  const rawTo =
    query?.dateTo || query?.to
      ? parseDate(query.dateTo ?? query.to!, true)
      : now;
  const from = Number.isNaN(rawFrom.getTime()) ? fallbackFrom : rawFrom;
  const to = Number.isNaN(rawTo.getTime()) ? now : rawTo;
  const normalized = from <= to ? { from, to } : { from: to, to: from };
  const days =
    Math.floor(
      (normalized.to.getTime() - normalized.from.getTime()) /
        (24 * 60 * 60 * 1000),
    ) + 1;
  if (days > 366 && !query?.allTime) {
    throw new BadRequestException('Analytics range cannot exceed 366 days');
  }
  return { ...normalized, timezone };
}

export function adSalesAnalyticsDateRules() {
  return [
    {
      metric: 'revenue.totalAgreedRevenue',
      dateField: 'placementScheduledAt',
      description:
        'Agreed placement revenue is attributed by placement scheduledAt.',
    },
    {
      metric: 'revenue.totalPaidRevenue',
      dateField: 'placementRecognitionAt',
      description:
        'Allocated paid revenue is attributed by publishedAt or, if not published, scheduledAt.',
    },
    {
      metric: 'placements.*',
      dateField: 'placementScheduledAt',
      description:
        'Placement and inventory metrics are attributed by placement scheduledAt.',
    },
    {
      metric: 'performance.actualViews*',
      dateField: 'placementPublishedAt',
      description:
        'Actual performance metrics are attributed by placement publishedAt when present.',
    },
    {
      metric: 'operations.overdueUnpaidSales',
      dateField: 'saleCreatedAt',
      description:
        'Overdue unpaid sales use sale createdAt for aging and current outstanding state.',
    },
  ] as const;
}

export function medianAdSalesDecimal(values: Prisma.Decimal[]) {
  if (!values.length) return decimal(0);
  const sorted = [...values].sort((left, right) => left.comparedTo(right));
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : sorted[middle - 1].add(sorted[middle]).div(2);
}

export function bucketAdSalesAnalyticsDate(
  value: Date,
  granularity: 'day' | 'week' | 'month',
  timezone = 'UTC',
) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const part = (kind: string) =>
    Number(parts.find((item) => item.type === kind)?.value);
  const date = new Date(Date.UTC(part('year'), part('month') - 1, part('day')));
  if (granularity === 'month') {
    date.setUTCDate(1);
  } else if (granularity === 'week') {
    const day = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() - day + 1);
  }
  date.setUTCHours(0, 0, 0, 0);
  return date.toISOString().slice(0, 10);
}

export function selectedAdSalesAnalyticsChannelIds(
  query: TelegramAdAnalyticsQueryDto,
) {
  return query.channelIds?.length ? query.channelIds : undefined;
}

type PaidAllocation = {
  amount: Prisma.Decimal | string | number;
  payment?: { status?: TelegramAdSalePaymentStatus | null } | null;
};

/** Contract debt is separate from placement-period recognized revenue. */
export function outstandingAdSalesPlacement(placement: {
  agreedPrice: Prisma.Decimal | string | number;
  paymentAllocations?: PaidAllocation[];
  status?: string;
  publishedAt?: Date | null;
  sale?: { dealKind?: string | null; payments?: unknown[] } | null;
}) {
  if (
    !placement.publishedAt &&
    ['CANCELLED', 'MISSED'].includes(placement.status ?? '')
  )
    return decimal(0);
  if (placement.sale?.dealKind !== 'LEADS' && placement.sale?.payments?.length)
    return decimal(0);
  const allocated = sumAdSalesPaidAllocations([placement]);
  return settleSale({
    dealKind: placement.sale?.dealKind,
    paid: allocated,
    agreed: decimal(placement.agreedPrice),
  }).outstanding;
}

export function sumAdSalesPaidAllocations(
  placements: Array<{
    scheduledAt?: Date;
    publishedAt?: Date | null;
    paymentAllocations?: PaidAllocation[];
    recognizedAllocations?: PaidAllocation[];
  }>,
  range?: { from: Date; to: Date },
) {
  return exactSum(
    placements
      .filter((placement) => {
        if (!range) return true;
        const date = placement.publishedAt ?? placement.scheduledAt;
        return date != null && date >= range.from && date <= range.to;
      })
      .flatMap(
        (placement) =>
          (range
            ? placement.recognizedAllocations
            : placement.paymentAllocations) ?? [],
      )
      .filter(
        (allocation) =>
          allocation.payment?.status !== TelegramAdSalePaymentStatus.VOIDED,
      )
      .map((allocation) => allocation.amount),
  );
}

export function commonAdSalesCurrency(
  items: Array<{ currency?: string | null }>,
): string | null {
  const currencies = [
    ...new Set(
      items
        .map((item) => item.currency?.toUpperCase())
        .filter((currency): currency is string => Boolean(currency)),
    ),
  ];
  return currencies.length === 1 ? currencies[0] : null;
}

export function startOfUtcDay(value: Date) {
  const date = new Date(value);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

export function endOfUtcDay(value: Date) {
  const date = new Date(value);
  date.setUTCHours(23, 59, 59, 999);
  return date;
}

export function listUtcDatesInRange(from: Date, to: Date) {
  const dates: Date[] = [];
  for (
    let cursor = startOfUtcDay(from);
    cursor <= to;
    cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000)
  ) {
    dates.push(new Date(cursor));
  }
  return dates;
}

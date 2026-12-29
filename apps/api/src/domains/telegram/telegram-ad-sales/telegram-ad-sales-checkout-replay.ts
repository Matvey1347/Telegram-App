import { BadRequestException, ConflictException } from '@nestjs/common';
import type { TelegramAdSale } from '@telegram-system/shared';
import {
  AD_SALE_CHECKOUT_KEY_USED,
  AD_SALE_SAVED_WITHOUT_THIS_POST,
  allocateTelegramAdSalesTotalPrice,
} from '@telegram-system/shared';
import { decimal } from './domain/decimal';
import { loadActiveJobSummaries } from '../../operations/workspace-jobs/workspace-job-subject-summaries';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';

type CheckoutIntent = Omit<CreateTelegramAdSaleCheckoutDto, 'payment'> & {
  payment?: CreateTelegramAdSaleCheckoutDto['payment'];
};

// Browsers add two-decimal shares as floats (0.57 + 1.34 = 1.9100000000000001).
// Such noise is a few float ulps of the total; 1e-12 of it leaves room for
// thousands of shares; the half-cent cap keeps every whole-cent difference
// a mismatch, however large the total.
const FLOAT_NOISE_RATIO = decimal('1e-12');
const HALF_CENT = decimal('0.005');

/** A split total's payment that differs from the total only by float noise is
 * the total: store the exact amount the user agreed to. Real mismatches stay. */
export function normalizeCheckoutPayment(
  dto: CheckoutIntent,
): CheckoutIntent['payment'] {
  const { payment, priceAllocation } = dto;
  if (!payment || priceAllocation?.mode !== 'PROPORTIONAL_BY_AUDIENCE') {
    return payment;
  }
  const total = decimal(priceAllocation.totalAmount);
  const noise = decimal(payment.amount).minus(total).abs();
  return noise.lt(HALF_CENT) && noise.lte(total.abs().times(FLOAT_NOISE_RATIO))
    ? { ...payment, amount: priceAllocation.totalAmount }
    : payment;
}

export function checkoutAgreedPrices(
  dto: CheckoutIntent,
  options: { enforceMinimumShare?: boolean } = {},
): number[] {
  if (dto.dealKind === 'LEADS') {
    const priced = dto.placements.some((item) => (item.agreedPrice ?? 0) !== 0);
    if (dto.priceAllocation || priced) {
      throw new BadRequestException('Lead deals require unpriced placements');
    }
    return dto.placements.map(() => 0);
  }
  if (dto.priceAllocation?.mode !== 'PROPORTIONAL_BY_AUDIENCE') {
    return dto.placements.map((placement) => placement.agreedPrice);
  }
  if (
    dto.payment &&
    !decimal(dto.payment.amount).equals(dto.priceAllocation.totalAmount)
  ) {
    throw new BadRequestException(
      'Payment amount must equal the total placement price',
    );
  }
  try {
    return allocateTelegramAdSalesTotalPrice(
      dto.priceAllocation.totalAmount,
      dto.placements.map((placement, index) => ({
        key: `${placement.telegramChannelId}:${index}`,
        weight: placement.recommendedPrice,
      })),
      options,
    ).map((share) => share.amount);
  } catch (error) {
    throw new BadRequestException(
      error instanceof Error ? error.message : 'Invalid total placement price',
    );
  }
}

/** Recover a committed checkout after a network/serialization/unique conflict.
 * Key is workspace-scoped on both records. Do not return another intent. */
export async function findCheckoutReplayId(
  prisma: PrismaService,
  workspaceId: string,
  key: string | null,
): Promise<string | null> {
  if (!key) return null;
  const sale = await prisma.telegramAdSale.findFirst({
    where: { workspaceId, idempotencyKey: key },
    select: { id: true },
  });
  if (sale) return sale.id;
  const payment = await prisma.telegramAdSalePayment.findFirst({
    where: { workspaceId, idempotencyKey: key },
    select: { telegramAdSaleId: true },
  });
  return payment?.telegramAdSaleId ?? null;
}

/** The post the request names is the one the saved placement has. A written one is only made after
 * the sale is saved, so a repeat may still have to make it. A request without a post says nothing:
 * the post may have been linked since. */
function samePost(
  saved: TelegramAdSale['placements'][number],
  requested: CheckoutIntent['placements'][number],
): boolean {
  if (requested.telegramPostId)
    return saved.telegramPostId === requested.telegramPostId;
  return !(
    requested.managedPostDraft &&
    saved.telegramPostId &&
    !saved.managedPostId
  );
}

/** Whether every requested placement can take a saved one of its own. `fits` lists the saved ones that
 * suit each. Placements of one channel and minute may differ only by the post, and the database returns
 * them in any order, so a placement gives its pair up when it has another. */
function canPair(fits: number[][]): boolean {
  const takenBy = new Map<number, number>();
  const pair = (requested: number, tried: Set<number>): boolean =>
    fits[requested].some((saved) => {
      if (tried.has(saved)) return false;
      tried.add(saved);
      const other = takenBy.get(saved);
      if (other !== undefined && !pair(other, tried)) return false;
      takenBy.set(saved, requested);
      return true;
    });
  return fits.every((_, requested) => pair(requested, new Set()));
}

/** The deal recorded under a checkout key, and which of its placements will go
 * out with a post. Keys of later payments are not checkout keys. */
export async function findCheckoutAttempt(
  prisma: PrismaService,
  workspaceId: string,
  key: string,
) {
  const sale = await prisma.telegramAdSale.findFirst({
    where: { workspaceId, idempotencyKey: key },
    select: {
      id: true,
      createdByUserId: true,
      placements: {
        select: {
          telegramChannelId: true,
          scheduledAt: true,
          managedPostId: true,
          status: true,
        },
      },
    },
  });
  if (!sale) return null;
  // An unfinished job is still making the posts: none of them is missing yet.
  const job = await loadActiveJobSummaries(
    prisma,
    workspaceId,
    'TELEGRAM_AD_SALE',
    [sale.id],
  );
  return {
    saleId: sale.id,
    createdByUserId: sale.createdByUserId,
    placements: sale.placements.map((item) => ({
      channelId: item.telegramChannelId,
      scheduledAt: item.scheduledAt.toISOString(),
      postReady:
        item.status !== 'CANCELLED' &&
        (job.has(sale.id) ||
          (item.managedPostId !== null &&
            ['SCHEDULED', 'PUBLISHED', 'COMPLETED'].includes(item.status))),
    })),
  };
}

export function assertCheckoutReplayMatches(
  sale: TelegramAdSale,
  dto: CheckoutIntent,
  key: string | null,
  generatedPaymentTimestamp = false,
): void {
  const prices = checkoutAgreedPrices(dto);
  // Deals saved before the 0.01 minimum share rule keep their old prices.
  const legacyPrices = checkoutAgreedPrices(dto, {
    enforceMinimumShare: false,
  });
  const placementsMatchPrices = (
    expected: number[],
    withPosts: boolean,
  ): boolean => {
    if (dto.placements.length !== sale.placements.length) return false;
    return canPair(
      dto.placements.map((requested, index) =>
        sale.placements.flatMap((saved, at) =>
          (!withPosts || samePost(saved, requested)) &&
          saved.telegramChannelId === requested.telegramChannelId &&
          new Date(saved.scheduledAt).getTime() ===
            new Date(requested.scheduledAt).getTime() &&
          saved.currency === requested.currency &&
          decimal(saved.agreedPrice).equals(expected[index]) &&
          (saved.telegramAdProductId ?? null) ===
            (requested.telegramAdProductId ?? null) &&
          (requested.topDurationMinutes == null ||
            saved.topDurationMinutesSnapshot ===
              requested.topDurationMinutes) &&
          // Without a format of the channel the sale itself names the feed.
          (requested.telegramAdProductId ||
            (Boolean(saved.isPermanentSnapshot) ===
              (requested.isPermanent === true) &&
              (requested.isPermanent === true ||
                (saved.feedDurationHoursSnapshot ?? null) ===
                  (requested.feedDurationHours ?? null)))) &&
          (saved.telegramChannelNetworkId ?? null) ===
            (requested.telegramChannelNetworkId ?? null) &&
          // Older clients do not send it, and a post ends it; otherwise the choice would be lost silently.
          (!requested.postPlan ||
            Boolean(requested.telegramPostId) ||
            saved.postPlan === requested.postPlan ||
            (!saved.postPlan &&
              Boolean(saved.managedPostId || saved.telegramPostId)))
            ? [at]
            : [],
        ),
      ),
    );
  };
  // One whole allocation variant must match, never a per-placement mix.
  const placementsMatch = (withPosts: boolean) =>
    placementsMatchPrices(prices, withPosts) ||
    placementsMatchPrices(legacyPrices, withPosts);
  const payments = sale.payments ?? [];
  const existing = payments.find((payment) => payment.idempotencyKey === key);
  const paymentMatches = dto.payment
    ? existing?.status === 'ACTIVE' &&
      existing.accountId === dto.payment.accountId &&
      decimal(existing.amount).equals(dto.payment.amount) &&
      existing.currency === dto.payment.currency &&
      (generatedPaymentTimestamp ||
        new Date(existing.paidAt).getTime() ===
          new Date(dto.payment.paidAt).getTime()) &&
      existing.notes === (dto.payment.notes?.trim() || null)
    : dto.paymentLater
      ? // A deal paid later was recorded with no payment of its own; one written afterwards changes nothing.
        sale.financeSkipped !== true && !existing
      : sale.financeSkipped === true && !payments.length;
  // The agreed leads and their price are not in the placements: a leads deal is priced only by them.
  const leadsMatch =
    dto.dealKind !== 'LEADS' ||
    ((sale.leadCount ?? null) === (dto.leadCount ?? null) &&
      (sale.leadUnitPrice == null
        ? dto.leadUnitPrice === undefined
        : dto.leadUnitPrice !== undefined &&
          decimal(sale.leadUnitPrice).equals(dto.leadUnitPrice)));
  if (
    dto.rejectReplay ||
    (sale.dealKind ?? 'PLACEMENT') !== (dto.dealKind ?? 'PLACEMENT') ||
    sale.settlementCurrency !== dto.settlementCurrency ||
    (sale.externalChannelOwner ?? null) !==
      (dto.externalChannelOwner?.trim() || null) ||
    (dto.advertiserId && sale.advertiserId !== dto.advertiserId) ||
    sale.status === 'CANCELLED' ||
    !leadsMatch ||
    !placementsMatch(false) ||
    !paymentMatches
  ) {
    throw new ConflictException({
      code: AD_SALE_CHECKOUT_KEY_USED,
      message:
        'Checkout idempotency key already belongs to a different or edited sale. Reload the existing deal.',
    });
  }
  if (!placementsMatch(true)) {
    throw new ConflictException({
      code: AD_SALE_SAVED_WITHOUT_THIS_POST,
      message:
        'The deal is already saved without this post. Open it and add the post.',
    });
  }
}

import type {
  TelegramAdSale,
  TelegramAdSaleCheckoutWorkflowResponse,
} from '@telegram-system/shared';
import { runBounded } from '../../../common/run-bounded';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';
import { checkoutPlacementSlotKey } from './telegram-ad-sales-checkout-replay';
import type { TelegramAdSalesService } from './telegram-ad-sales.service';

type CheckoutPlacements = CreateTelegramAdSaleCheckoutDto['placements'];
type SalePlacement = TelegramAdSale['placements'][number];
type PlacementMatch = SalePlacement | 'ambiguous' | null;

export type CheckoutWorkflowProgress = (
  item: { operation: string; message: string; placementId?: string },
  current: number,
  total: number,
) => void;

function matchCheckoutPlacements(
  inputs: CheckoutPlacements,
  placements: TelegramAdSale['placements'],
  committedPlacementIds?: readonly string[],
): PlacementMatch[] {
  const requestedSlots = inputs.map(checkoutPlacementSlotKey);
  if (committedPlacementIds) {
    const byId = new Map(
      placements.map((placement) => [placement.id, placement]),
    );
    return requestedSlots.map((slot, index) => {
      const placement = byId.get(committedPlacementIds[index]);
      return slot && placement && checkoutPlacementSlotKey(placement) === slot
        ? placement
        : null;
    });
  }

  const bySlot = new Map<string, SalePlacement | 'ambiguous'>();
  for (const placement of placements) {
    const slot = checkoutPlacementSlotKey(placement);
    if (slot) bySlot.set(slot, bySlot.has(slot) ? 'ambiguous' : placement);
  }
  const requestedCounts = new Map<string, number>();
  for (const slot of requestedSlots) {
    if (slot) requestedCounts.set(slot, (requestedCounts.get(slot) ?? 0) + 1);
  }
  return requestedSlots.map((slot) => {
    if (!slot) return null;
    const placement = bySlot.get(slot);
    if (placement && requestedCounts.get(slot) !== 1) return 'ambiguous';
    return placement ?? null;
  });
}

export async function executeCheckoutWorkflow({
  salesService,
  userId,
  inputs,
  sale,
  committedPlacementIds,
  onProgress,
}: {
  salesService: Pick<
    TelegramAdSalesService,
    'createManagedPostFromPlacement' | 'scheduleSale' | 'getSale'
  >;
  userId: string;
  inputs: CheckoutPlacements;
  sale: TelegramAdSale;
  committedPlacementIds?: readonly string[];
  onProgress?: CheckoutWorkflowProgress;
}): Promise<TelegramAdSaleCheckoutWorkflowResponse> {
  const total =
    1 + inputs.filter((placement) => placement.managedPostDraft).length * 2;
  let current = 0;
  const report = (item: Parameters<CheckoutWorkflowProgress>[0]) =>
    onProgress?.(item, ++current, total);
  report({
    operation: 'CREATE_SALE',
    message: sale.externalChannelOwner
      ? 'Sale and payment saved'
      : 'Sale and placements saved',
  });
  const matches = matchCheckoutPlacements(
    inputs,
    sale.placements,
    committedPlacementIds,
  );
  const failures: TelegramAdSaleCheckoutWorkflowResponse['failures'] = [];
  const schedulePlacementIds: string[] = [];
  let successful = 1;
  let skipped = 0;

  await runBounded(inputs, 4, async (input, index) => {
    const managedPostDraft = input.managedPostDraft;
    if (!managedPostDraft) return;
    const placement = matches[index];
    if (!placement || placement === 'ambiguous') {
      failures.push({
        placementId: '',
        channelId: input.telegramChannelId,
        operation: 'CREATE_POST',
        message:
          placement === 'ambiguous'
            ? 'Reserved placement is ambiguous for this channel and time'
            : 'Reserved placement could not be matched',
      });
      skipped += 1;
      report({ operation: 'CREATE_POST', message: 'Post creation skipped' });
      report({ operation: 'SCHEDULE_POST', message: 'Scheduling skipped' });
      return;
    }
    if (placement.managedPostId) {
      skipped += 1;
      report({
        operation: 'CREATE_POST',
        placementId: placement.id,
        message: 'Post already exists',
      });
      if (!['SCHEDULED', 'PUBLISHED'].includes(placement.status)) {
        schedulePlacementIds.push(placement.id);
      } else {
        report({
          operation: 'SCHEDULE_POST',
          placementId: placement.id,
          message: 'Post already scheduled',
        });
      }
      return;
    }
    try {
      await salesService.createManagedPostFromPlacement(
        userId,
        sale.id,
        placement.id,
        {
          ...managedPostDraft,
          buttonRows: managedPostDraft.buttonRows ?? [],
        },
      );
      successful += 1;
      schedulePlacementIds.push(placement.id);
      report({
        operation: 'CREATE_POST',
        placementId: placement.id,
        message: 'Advertising post created',
      });
    } catch (error) {
      failures.push({
        placementId: placement.id,
        channelId: input.telegramChannelId,
        operation: 'CREATE_POST',
        message:
          error instanceof Error ? error.message : 'Could not create post',
      });
      skipped += 1;
      report({
        operation: 'CREATE_POST',
        placementId: placement.id,
        message: 'Post creation failed',
      });
      report({
        operation: 'SCHEDULE_POST',
        placementId: placement.id,
        message: 'Scheduling skipped',
      });
    }
  });
  if (schedulePlacementIds.length) {
    const scheduled = await salesService.scheduleSale(userId, sale.id, {
      placements: schedulePlacementIds.map((placementId) => ({ placementId })),
    });
    for (const result of scheduled.results) {
      const placement = sale.placements.find(
        (item) => item.id === result.placementId,
      );
      if (result.success) {
        successful += 1;
        report({
          operation: 'SCHEDULE_POST',
          placementId: String(result.placementId),
          message: 'Post scheduled',
        });
        continue;
      }
      failures.push({
        placementId: String(result.placementId),
        channelId: placement?.telegramChannelId ?? '',
        operation: 'SCHEDULE_POST',
        message:
          typeof result.error === 'string'
            ? result.error
            : 'Could not schedule post',
      });
      report({
        operation: 'SCHEDULE_POST',
        placementId: String(result.placementId),
        message: 'Post scheduling failed',
      });
    }
  }
  return {
    sale: (await salesService.getSale(userId, sale.id)) as TelegramAdSale,
    summary: {
      total,
      successful,
      failed: failures.length,
      skipped,
    },
    failures,
  };
}

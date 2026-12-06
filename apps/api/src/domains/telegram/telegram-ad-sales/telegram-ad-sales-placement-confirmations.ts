import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

export async function sendPlacementConfirmations(
  operations: Pick<TelegramAdSalesOperations, 'botConfirmation'>,
  userId: string,
  saleId: string,
  published: boolean,
) {
  // The placement result was already committed. Notification failure cannot
  // change its status or postpone scheduling the other placements in a sale.
  await Promise.allSettled([
    Promise.resolve().then(() =>
      operations.botConfirmation.sendScheduledOnce(userId, saleId),
    ),
  ]);
  if (published)
    await Promise.allSettled([
      Promise.resolve().then(() =>
        operations.botConfirmation.sendPublishedOnce(saleId),
      ),
    ]);
}

import { ConflictException } from '@nestjs/common';
import type { PlacementWriteFence } from './telegram-ad-sale-placement-edit-fence';
import {
  assertLiveNativePublicationDue,
  type NativePublicationDueClaim,
} from './telegram-ad-sales-native-publication-due.store';

/** System observation of an accepted schedule: never grants actor write authority. */
export function nativePublicationDueFence(
  claim: NativePublicationDueClaim,
  stopped: () => boolean,
): PlacementWriteFence {
  return async (tx, workspaceId) => {
    if (stopped() || workspaceId !== claim.workspaceId)
      throw new ConflictException(
        'The accepted publication scope or lease is no longer live.',
      );
    await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
    await assertLiveNativePublicationDue(tx, claim);
    const placements = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "TelegramAdSalePlacement"
        WHERE id=${claim.telegramAdSalePlacementId} AND "workspaceId"=${workspaceId}
          AND "telegramAdSaleId"=${claim.telegramAdSaleId}
          AND "telegramChannelId"=${claim.telegramChannelId}
          AND "managedPostId"=${claim.managedPostId}
        FOR UPDATE NOWAIT
      `;
    const sales = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "TelegramAdSale"
        WHERE id=${claim.telegramAdSaleId} AND "workspaceId"=${workspaceId}
        FOR SHARE NOWAIT
      `;
    if (!placements.length || !sales.length || stopped())
      throw new ConflictException(
        'The accepted publication scope or lease is no longer live.',
      );
  };
}

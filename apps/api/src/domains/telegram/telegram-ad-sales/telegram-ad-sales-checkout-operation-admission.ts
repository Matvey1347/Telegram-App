import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { WorkspaceService } from '../../../common/workspace.service';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';
import {
  findCheckoutOperationForCommand,
  persistCheckoutOperation,
} from './telegram-ad-sales-checkout-operation-store';
import {
  normalizeCheckout,
  type CheckoutIntent,
} from './telegram-ad-sales-checkout-replay';
import { checkoutWorkflowRequestFingerprint } from './telegram-ad-sales-checkout-workflow-binding';

export type CheckoutCommand = {
  workspaceId: string;
  clientCommandId: string;
  requestFingerprint: string;
};

type AcceptedCheckout = {
  saleId: string;
  operationId?: string;
  refreshAdvertiser?: () => Promise<void>;
};

export async function admitCheckoutOperation(
  prisma: PrismaService,
  workspace: WorkspaceService,
  userId: string,
  clientCommandId: string,
  dto: CreateTelegramAdSaleCheckoutDto,
  commit: (
    checkout: CheckoutIntent,
    command: CheckoutCommand,
  ) => Promise<AcceptedCheckout>,
) {
  const checkout = normalizeCheckout(dto);
  if (!checkout.idempotencyKey?.trim())
    throw new BadRequestException(
      'An idempotency key is required for durable checkout.',
    );
  if (
    checkout.externalChannelOwner ||
    !checkout.placements.some((item) => item.managedPostDraft)
  )
    throw new BadRequestException(
      'Durable checkout requires at least one placement with a managed draft.',
    );
  if (
    checkout.placements.some(
      (item) => item.managedPostDraft && item.telegramPostId,
    )
  )
    throw new BadRequestException(
      'A placement cannot have both a published post and a new draft.',
    );

  const workspaceId = await workspace.resolveWorkspaceIdForUser(userId);
  const scope = { workspaceId, actorUserId: userId, clientCommandId };
  const requestFingerprint = checkoutWorkflowRequestFingerprint(checkout);
  const replay = async () => {
    const prior = await findCheckoutOperationForCommand(prisma, scope);
    if (!prior) return null;
    if (prior.requestFingerprint !== requestFingerprint)
      throw new ConflictException(
        'This checkout command already identifies a different request.',
      );
    return {
      id: prior.id,
      saleId: prior.telegramAdSaleId,
      refreshAdvertiser: undefined,
    };
  };
  const prior = await replay();
  if (prior) return prior;
  try {
    const result = await commit(checkout, {
      workspaceId,
      clientCommandId,
      requestFingerprint,
    });
    if (result.operationId)
      return {
        id: result.operationId,
        saleId: result.saleId,
        refreshAdvertiser: result.refreshAdvertiser,
      };
    throw new ConflictException('The checkout operation was not accepted.');
  } catch (error) {
    const accepted = await replay();
    if (accepted) return accepted;
    throw error;
  }
}

export function persistAcceptedCheckout(
  tx: Prisma.TransactionClient,
  command: CheckoutCommand,
  actorUserId: string,
  telegramAdSaleId: string,
  checkout: CheckoutIntent,
  placementIds: readonly string[],
) {
  return persistCheckoutOperation(tx, {
    ...command,
    actorUserId,
    telegramAdSaleId,
    financeSkipped: checkout.financeSkipped === true,
    stages: checkout.placements.flatMap((placement, ordinal) =>
      placement.managedPostDraft
        ? [
            {
              ordinal,
              telegramAdSalePlacementId: placementIds[ordinal],
              telegramChannelId: placement.telegramChannelId,
              bookedAt: new Date(placement.scheduledAt),
              draft: {
                ...placement.managedPostDraft,
              } as Prisma.InputJsonObject,
            },
          ]
        : [],
    ),
  });
}

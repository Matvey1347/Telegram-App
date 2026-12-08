import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type TelegramAdSalePlacementEditReceipt as ReceiptRow } from '@prisma/client';
import {
  type TelegramAdSalePlacementEditReceipt,
  type TelegramAdSalePlacementLocalRescheduleEvidence,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { managedPostSendPayloadHash } from '../telegram-channels/telegram-managed-post-send-journal.service';
import { UpdateTelegramAdSalePlacementDto } from './dto';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

function view(row: ReceiptRow): TelegramAdSalePlacementEditReceipt {
  return {
    id: row.id,
    saleId: row.telegramAdSaleId,
    placementId: row.telegramAdSalePlacementId,
    clientCommandId: row.clientCommandId,
    status: 'SUCCESS',
    acceptedAt: row.createdAt.toISOString(),
    expectedUpdatedAt: row.expectedUpdatedAt.toISOString(),
    resultUpdatedAt: row.resultUpdatedAt.toISOString(),
    ...(row.publicationReschedule && {
      publicationReschedule:
        row.publicationReschedule as TelegramAdSalePlacementLocalRescheduleEvidence,
    }),
  };
}

function fingerprint(
  saleId: string,
  placementId: string,
  edit: UpdateTelegramAdSalePlacementDto,
) {
  const expected = new Date(edit.expectedUpdatedAt ?? '');
  if (!Number.isFinite(expected.getTime()))
    throw new BadRequestException('A valid expectedUpdatedAt is required');
  if (
    edit.status !== undefined ||
    edit.managedPostId !== undefined ||
    edit.telegramPostId !== undefined
  )
    throw new BadRequestException('Use a dedicated publication operation');
  // The legacy PATCH DTO permits null on optional fields. Do not accept
  // unintentional nulls on the durable path.
  const fields = Object.entries(edit).filter(
    ([key, value]) => key !== 'expectedUpdatedAt' && value !== undefined,
  );
  const nullable = new Set([
    'telegramAdProductId',
    'manualPriceReason',
    'quotedCpm',
  ]);
  if (
    !fields.length ||
    fields.some(([key, value]) => value === null && !nullable.has(key))
  )
    throw new BadRequestException(
      'A nonempty local placement edit is required',
    );
  return managedPostSendPayloadHash({
    version: 1,
    saleId,
    placementId,
    edit: {
      ...edit,
      expectedUpdatedAt: expected,
      scheduledAt:
        edit.scheduledAt === undefined ? undefined : new Date(edit.scheduledAt),
    },
  });
}

@Injectable()
export class TelegramAdSalesPlacementEditReceiptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly sales: TelegramAdSalesService,
    private readonly httpAccess: TelegramAdSalesHttpAuthorizationService,
  ) {}

  async get(
    userId: string,
    saleId: string,
    placementId: string,
    clientCommandId: string,
  ) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const row = await this.prisma.telegramAdSalePlacementEditReceipt.findUnique(
      {
        where: {
          workspaceId_actorUserId_clientCommandId: {
            workspaceId,
            actorUserId: userId,
            clientCommandId,
          },
        },
      },
    );
    if (
      !row ||
      row.telegramAdSaleId !== saleId ||
      row.telegramAdSalePlacementId !== placementId
    )
      throw new NotFoundException('Placement edit receipt not found');
    return view(row);
  }

  async edit(
    userId: string,
    saleId: string,
    placementId: string,
    commandId: string,
    edit: UpdateTelegramAdSalePlacementDto,
  ) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const requestHash = fingerprint(saleId, placementId, edit);
    const clientCommandId = commandId.toLowerCase();
    const key = { workspaceId, actorUserId: userId, clientCommandId };
    const where = { workspaceId_actorUserId_clientCommandId: key };
    const exact = (row: ReceiptRow) => {
      if (
        row.requestHash !== requestHash ||
        row.telegramAdSaleId !== saleId ||
        row.telegramAdSalePlacementId !== placementId
      )
        throw new ConflictException(
          'Command ID is already bound to a different placement edit',
        );
      return view(row);
    };
    const existing =
      await this.prisma.telegramAdSalePlacementEditReceipt.findUnique({
        where,
      });
    if (existing) return exact(existing);
    // Avoid preflight work for callers who cannot edit this sale. The
    // authoritative permissions and sale ownership are checked again in tx.
    try {
      await this.httpAccess.requireSale(userId, saleId, 'edit');
      await this.sales.updatePlacement(userId, saleId, placementId, edit, {
        beforeWrite: async (tx, effectWorkspaceId) => {
          if (effectWorkspaceId !== workspaceId)
            throw new ForbiddenException('Placement workspace changed');
          await this.httpAccess.placementEditFence(
            userId,
            saleId,
            placementId,
          )(tx, workspaceId);
        },
        afterWrite: async (tx, placement, publicationReschedule) => {
          await tx.telegramAdSalePlacementEditReceipt.create({
            data: {
              ...key,
              telegramAdSaleId: saleId,
              telegramAdSalePlacementId: placementId,
              requestHash,
              expectedUpdatedAt: new Date(edit.expectedUpdatedAt!),
              resultUpdatedAt: placement.updatedAt,
              ...(publicationReschedule && { publicationReschedule }),
            },
          });
        },
      });
    } catch (error) {
      // A lost commit acknowledgement or concurrent exact command can leave
      // a receipt even when the caller sees an error. No blind mutation retry.
      const committed =
        await this.prisma.telegramAdSalePlacementEditReceipt.findUnique({
          where,
        });
      if (committed) return exact(committed);
      throw error;
    }
    const committed =
      await this.prisma.telegramAdSalePlacementEditReceipt.findUniqueOrThrow({
        where,
      });
    return exact(committed);
  }
}

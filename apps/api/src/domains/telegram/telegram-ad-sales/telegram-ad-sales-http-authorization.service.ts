import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { hasWorkspacePermission } from '@telegram-system/shared';
import type { PlacementWriteFence } from './telegram-ad-sale-placement-edit-fence';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

/** HTTP authorization boundary: service callers in the bot/publication lanes
 * have their own authorization and must not depend on request-scoped state. */
@Injectable()
export class TelegramAdSalesHttpAuthorizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  async requireCreate(userId: string, registerPayment = false) {
    await this.authorization.require(userId, 'adSales.sales.create');
    if (registerPayment)
      await this.authorization.require(userId, 'adSales.sales.registerPayment');
  }

  requireCheckoutHistory(userId: string) {
    return this.authorization.require(userId, 'adSales.sales.view');
  }

  async requireSale(
    userId: string,
    saleId: string,
    action: 'view' | 'edit' | 'delete',
    registerPayment = false,
  ) {
    const access = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    let ownership = {};
    if (action === 'view') {
      if (
        (await this.authorization.can(userId, 'adSales.sales.editOwn')) &&
        !(await this.authorization.can(userId, 'adSales.sales.editAny'))
      ) {
        ownership = { assignedMemberId: access.memberId };
      }
    } else {
      ownership = await this.authorization.scope(
        userId,
        `adSales.sales.${action}Own`,
        `adSales.sales.${action}Any`,
      );
    }
    if (registerPayment)
      await this.authorization.require(userId, 'adSales.sales.registerPayment');
    const sale = await this.prisma.telegramAdSale.findFirst({
      where: { id: saleId, workspaceId: access.workspaceId, ...ownership },
      select: { id: true },
    });
    if (!sale) throw new NotFoundException('Telegram ad sale not found');
  }

  /** Recheck ownership after fresh permission locks and before a short
   * placement effect. Publication's scoped placement-first NOWAIT order. */
  placementEditFence(
    userId: string,
    saleId: string,
    placementId: string,
  ): PlacementWriteFence {
    return async (tx, workspaceId) => {
      const access = await this.authorization.requireInTransaction(
        tx,
        userId,
        workspaceId,
        ['adSales.sales.view'],
      );
      const placements = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM "TelegramAdSalePlacement"
        WHERE id=${placementId} AND "workspaceId"=${workspaceId}
          AND "telegramAdSaleId"=${saleId}
        FOR UPDATE NOWAIT
      `);
      const [sale] = await tx.$queryRaw<
        Array<{ assignedMemberId: string | null }>
      >(Prisma.sql`
        SELECT "assignedMemberId" FROM "TelegramAdSale"
        WHERE id=${saleId} AND "workspaceId"=${workspaceId}
        FOR SHARE NOWAIT
      `);
      if (
        !placements.length ||
        !sale ||
        (!hasWorkspacePermission(access, 'adSales.sales.editAny') &&
          !(
            hasWorkspacePermission(access, 'adSales.sales.editOwn') &&
            sale.assignedMemberId === access.memberId
          ))
      )
        throw new NotFoundException('Telegram ad sale not found');
    };
  }
}

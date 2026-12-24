import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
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
    const access = await this.authorization.require(
      userId,
      'adSales.sales.create',
    );
    if (registerPayment)
      await this.authorization.require(userId, 'adSales.sales.registerPayment');
    return access.workspaceId;
  }

  async paymentScope(userId: string) {
    await this.authorization.require(userId, 'adSales.sales.view');
    await this.authorization.require(userId, 'adSales.sales.registerPayment');
    return this.authorization.scope(
      userId,
      'adSales.sales.editOwn',
      'adSales.sales.editAny',
    );
  }

  /** Whether the member may open this sale. */
  async canView(userId: string, saleId: string): Promise<boolean> {
    try {
      await this.requireSale(userId, saleId, 'view');
      return true;
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      )
        return false;
      throw error;
    }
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
    return access.workspaceId;
  }
}

import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';
import { ownAdSalesOnly } from './own-ad-sales-only';
import { advertisedChannelScope } from './telegram-advertised-channel-scope';

/** HTTP authorization boundary: service callers in the bot/publication lanes
 * have their own authorization and must not depend on request-scoped state. */
@Injectable()
export class TelegramAdSalesHttpAuthorizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  advertisedScope(userId: string) {
    return advertisedChannelScope(this.authorization, userId);
  }

  async requireCreate(userId: string, registerPayment = false) {
    const access = await this.authorization.require(
      userId,
      'adSales.sales.create',
    );
    if (registerPayment)
      await this.authorization.require(userId, 'adSales.sales.registerPayment');
    return access.workspaceId;
  }

  /** Recording money needs its own permission. A checkout that records none needs only the right to
   * create; the payment itself decides, so a flag beside a payment never waives the permission. */
  async requireCheckout(
    userId: string,
    dto: Pick<
      CreateTelegramAdSaleCheckoutDto,
      | 'dealKind'
      | 'expectedAccountId'
      | 'financeSkipped'
      | 'payment'
      | 'paymentLater'
    >,
  ) {
    const withoutMoney =
      !dto.payment &&
      (dto.financeSkipped || dto.paymentLater || dto.dealKind === 'LEADS');
    const workspaceId = await this.requireCreate(userId, !withoutMoney);
    await this.requireExpectedAccount(userId, dto.expectedAccountId);
    return workspaceId;
  }

  /** A member names only an account they may see in Finance. The account the deal already has is in the
   * deal's own answer, so sending it back unchanged needs nothing more. */
  async requireExpectedAccount(
    userId: string,
    accountId: string | null | undefined,
    saleId?: string,
  ) {
    if (!accountId) return;
    if (
      saleId &&
      (await this.prisma.telegramAdSale.findFirst({
        where: { id: saleId, expectedAccountId: accountId },
        select: { id: true },
      }))
    )
      return;
    const { workspaceId, memberId } = await this.authorization.require(
      userId,
      'finance.view',
    );
    // The same narrowing as in AccountsService: who edits only their own accounts sees only those.
    const ownOnly =
      (await this.authorization.can(userId, 'finance.editOwn')) &&
      !(await this.authorization.can(userId, 'finance.editAny'));
    const account = await this.prisma.account.findFirst({
      where: {
        id: accountId,
        workspaceId,
        ...(ownOnly ? { assignedMemberId: memberId } : {}),
      },
      select: { id: true },
    });
    if (!account) throw new NotFoundException('Account not found');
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
      if (await ownAdSalesOnly(this.authorization, userId)) {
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

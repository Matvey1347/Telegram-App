import { UseInterceptors } from '@nestjs/common';
import { SaleAccountVisibilityInterceptor } from './sale-account-visibility.interceptor';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import {
  ChangeTelegramAdSaleCurrencyDto,
  CreateTelegramAdSalePaymentDto,
  ConvertDealDto,
  PayLeadsDto,
  DeleteTelegramAdSalePaymentQueryDto,
  UpdateTelegramAdSalePaymentDto,
  VoidTelegramAdSalePaymentDto,
} from './dto';
import { TelegramAdSalePaymentDeletionService } from './telegram-ad-sale-payment-deletion.service';
import { TelegramAdSaleIdleGuard } from './telegram-ad-sale-idle.guard';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

@UseGuards(JwtAuthGuard, TelegramAdSaleIdleGuard)
@UseInterceptors(SaleAccountVisibilityInterceptor)
@Controller('telegram-ad-sales')
export class TelegramAdSalesPaymentsController {
  constructor(
    private readonly service: TelegramAdSalesService,
    private readonly paymentDeletion: TelegramAdSalePaymentDeletionService,
    private readonly access: TelegramAdSalesHttpAuthorizationService,
  ) {}

  @Patch(':saleId/pricing')
  async convertDeal(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Body() dto: ConvertDealDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit', true);
    return this.service.convertDeal(user.sub, saleId, dto);
  }

  @Post('pay-leads')
  async payLeads(@CurrentUser() user: JwtUser, @Body() dto: PayLeadsDto) {
    const scope = await this.access.paymentScope(user.sub);
    return this.service.payLeads(user.sub, dto, scope.assignedMemberId);
  }

  @Post(':saleId/payments')
  async createPayment(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Body() dto: CreateTelegramAdSalePaymentDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit', true);
    return this.service.createPayment(user.sub, saleId, dto);
  }

  @Get(':saleId/payments')
  async listPayments(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
  ) {
    await this.access.requireSale(user.sub, saleId, 'view');
    return this.service.listPayments(user.sub, saleId);
  }

  @Patch(':saleId/payments/:paymentId')
  async updatePayment(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: UpdateTelegramAdSalePaymentDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit', true);
    return this.service.updatePayment(user.sub, saleId, paymentId, dto);
  }

  @Post(':saleId/change-currency')
  async changeSaleCurrency(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Body() dto: ChangeTelegramAdSaleCurrencyDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit', true);
    return this.service.changeSaleCurrency(user.sub, saleId, dto) as unknown;
  }

  @Post(':saleId/payments/:paymentId/void')
  async voidPayment(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: VoidTelegramAdSalePaymentDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit', true);
    return this.service.voidPayment(user.sub, saleId, paymentId, dto);
  }

  @Delete(':saleId/payments/:paymentId')
  async deletePayment(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('paymentId') paymentId: string,
    @Query() query: DeleteTelegramAdSalePaymentQueryDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit', true);
    return this.paymentDeletion.deleteActivePayment(
      user.sub,
      saleId,
      paymentId,
      {
        clearDealAmount: query.clearDealAmount,
        ...(query.expectedUpdatedAt === undefined
          ? {}
          : { expectedUpdatedAt: query.expectedUpdatedAt }),
      },
    );
  }
}

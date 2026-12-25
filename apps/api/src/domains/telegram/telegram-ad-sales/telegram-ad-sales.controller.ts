import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import {
  CreateTelegramAdSaleDto,
  CreateTelegramAdSaleCheckoutDto,
  TelegramAdSalesBulkCreateDto,
  UpdateTelegramAdSaleDto,
  TelegramAdSaleEditWorkflowDto,
  TelegramAdSaleDisplayQueryDto,
} from './dto';
import { TelegramAdSalesBulkService } from './telegram-ad-sales-bulk.service';
import { TelegramAdSaleIdleGuard } from './telegram-ad-sale-idle.guard';
import { TelegramAdSalesCheckoutAdmissionService } from './telegram-ad-sales-checkout-admission.service';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesEditWorkflowService } from './telegram-ad-sales-edit-workflow.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import { TelegramAdSaleBotNotificationService } from './telegram-ad-sale-bot-notification.service';

import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdCampaignTrackingService } from './telegram-ad-campaign-tracking.service';

@UseGuards(JwtAuthGuard, TelegramAdSaleIdleGuard)
@Controller('telegram-ad-sales')
export class TelegramAdSalesController {
  constructor(
    private readonly service: TelegramAdSalesService,
    private readonly bulkService: TelegramAdSalesBulkService,
    private readonly checkoutService: TelegramAdSalesCheckoutService,
    private readonly editWorkflowService: TelegramAdSalesEditWorkflowService,
    private readonly botConfirmation: TelegramAdSaleBotNotificationService,
    private readonly streamResponse: StreamResponseService,
    private readonly access: TelegramAdSalesHttpAuthorizationService,
    private readonly campaignTracking: TelegramAdCampaignTrackingService,
    private readonly checkoutAdmission: TelegramAdSalesCheckoutAdmissionService,
  ) {}

  @Get(':saleId/bot-notification-preview')
  async botNotificationPreview(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
  ) {
    await this.access.requireSale(user.sub, saleId, 'view');
    return this.botConfirmation.preview(user.sub, saleId);
  }

  @Post(':saleId/send-to-bot')
  async sendToBot(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.botConfirmation.send(user.sub, saleId);
  }

  @Post('bulk')
  async bulkCreate(
    @CurrentUser() user: JwtUser,
    @Body() dto: TelegramAdSalesBulkCreateDto,
  ) {
    await this.access.requireCreate(user.sub);
    return this.bulkService.create(user.sub, dto);
  }

  @Post('checkout')
  async createPaidReservedSale(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTelegramAdSaleCheckoutDto,
  ) {
    await this.access.requireCreate(
      user.sub,
      !dto.financeSkipped && dto.dealKind !== 'LEADS',
    );
    return this.checkoutService.create(user.sub, dto);
  }

  /** Saves the deal and starts the job that creates and schedules its posts. */
  @Post('checkout-jobs')
  @HttpCode(202)
  async admitCheckout(
    @CurrentUser() user: JwtUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateTelegramAdSaleCheckoutDto,
  ) {
    await this.access.requireCreate(
      user.sub,
      !dto.financeSkipped && dto.dealKind !== 'LEADS',
    );
    return this.checkoutAdmission.admit(user.sub, dto, key);
  }

  @Post('checkout-workflow')
  async createPaidReservedSaleWorkflow(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTelegramAdSaleCheckoutDto,
    @Res() res: Response,
  ) {
    await this.access.requireCreate(
      user.sub,
      !dto.financeSkipped && dto.dealKind !== 'LEADS',
    );
    return this.streamResponse.stream(res, {
      eventPrefix: 'telegram_ad_sales.checkout_workflow',
      persistLifecycleLogs: false,
      action: (onProgress) =>
        this.checkoutService.createWorkflow(user.sub, dto, onProgress),
    });
  }

  @Get(':id')
  async getSale(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: TelegramAdSaleDisplayQueryDto,
  ) {
    const workspaceId = await this.access.requireSale(user.sub, id, 'view');
    return this.service.getSaleForDisplay(
      workspaceId,
      id,
      query.displayCurrency,
    ) as unknown;
  }

  @Get('sales/:saleId/campaign-tracking')
  async getCampaignTracking(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
  ) {
    const workspaceId = await this.access.requireSale(user.sub, saleId, 'view');
    return this.campaignTracking.getCampaign(workspaceId, saleId);
  }

  @Post()
  async createSale(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTelegramAdSaleDto,
  ) {
    await this.access.requireCreate(user.sub);
    return this.service.createSale(user.sub, dto) as unknown;
  }

  @Patch(':id')
  async updateSale(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateTelegramAdSaleDto,
  ) {
    await this.access.requireSale(user.sub, id, 'edit');
    return this.service.updateSale(user.sub, id, dto) as unknown;
  }

  @Post(':saleId/edit-workflow')
  async saveSaleWorkflow(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Body() dto: TelegramAdSaleEditWorkflowDto,
    @Res() res: Response,
  ) {
    await this.access.requireSale(
      user.sub,
      saleId,
      'edit',
      dto.payments.length > 0,
    );
    return this.streamResponse.stream(res, {
      eventPrefix: 'telegram_ad_sales.edit_workflow',
      persistLifecycleLogs: false,
      action: (onProgress) =>
        this.editWorkflowService.save(user.sub, saleId, dto, onProgress),
    });
  }

  @Delete(':id')
  async deleteSale(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.access.requireSale(user.sub, id, 'delete', true);
    return this.service.deleteSale(user.sub, id);
  }
}

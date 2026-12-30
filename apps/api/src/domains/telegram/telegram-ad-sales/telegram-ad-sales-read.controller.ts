import { UseInterceptors } from '@nestjs/common';
import { SaleAccountVisibilityInterceptor } from './sale-account-visibility.interceptor';
import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import {
  CreateTelegramAdQuoteDto,
  TelegramAdAvailabilityQueryDto,
  TelegramAdSalesQueryDto,
} from './dto';
import { TelegramAdQuotePreviewBatchRequestDto } from './telegram-ad-sales-quote-preview.dto';
import { TelegramAdSalesQuotePreviewService } from './telegram-ad-sales-quote-preview.service';
import { TelegramAdSalesSaleReadService } from './telegram-ad-sales-sale-read.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdvertiserPhotoService } from '../telegram-crm/telegram-advertiser-photo.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

@UseGuards(JwtAuthGuard)
@UseInterceptors(SaleAccountVisibilityInterceptor)
@Controller('telegram-ad-sales')
export class TelegramAdSalesReadController {
  constructor(
    private readonly service: TelegramAdSalesService,
    private readonly quotePreviewService: TelegramAdSalesQuotePreviewService,
    private readonly saleReadService: TelegramAdSalesSaleReadService,
    private readonly access: TelegramAdSalesHttpAuthorizationService,
    private readonly photos?: TelegramAdvertiserPhotoService,
  ) {}

  @Post('quotes')
  async createQuote(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTelegramAdQuoteDto,
  ) {
    await this.access.requireCreate(user.sub);
    return this.service.createQuote(user.sub, dto);
  }

  @Post('quotes/preview')
  previewQuotes(
    @CurrentUser() user: JwtUser,
    @Body() dto: TelegramAdQuotePreviewBatchRequestDto,
  ) {
    return this.quotePreviewService.previewBatch(user.sub, dto);
  }

  @Post('availability')
  availability(
    @CurrentUser() user: JwtUser,
    @Body() dto: TelegramAdAvailabilityQueryDto,
  ) {
    return this.service.availability(user.sub, dto);
  }

  @Get()
  async listSales(
    @CurrentUser() user: JwtUser,
    @Query() query: TelegramAdSalesQueryDto,
  ) {
    const page = await this.saleReadService.listSales(user.sub, query);
    // Shown clients without a photo get one in the background (task 9889).
    this.photos?.request(
      page.items[0]?.workspaceId,
      page.items.map((sale) => ({
        ...sale.advertiserSummary,
        id: sale.advertiserId,
      })),
    );
    return page;
  }
}

import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import {
  AttachPlacementManagedPostDto,
  CancelPlacementDto,
  CompletePermanentPlacementDto,
  CreateTelegramAdSalePlacementDto,
  CreatePlacementManagedPostDto,
  DetachPlacementManagedPostDto,
  PublishPlacementDto,
  ReserveTelegramAdSaleDto,
  ReschedulePlacementDto,
  RetryPlacementDeletionDto,
  SchedulePlacementDto,
  ScheduleSaleDto,
  UpdateTelegramAdSalePlacementDto,
} from './dto';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales')
export class TelegramAdSalesPlacementController {
  constructor(
    private readonly service: TelegramAdSalesService,
    private readonly streamResponse: StreamResponseService,
    private readonly access: TelegramAdSalesHttpAuthorizationService,
  ) {}

  @Post(':id/placements')
  async addPlacement(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateTelegramAdSalePlacementDto,
  ) {
    await this.access.requireSale(user.sub, id, 'edit');
    return this.service.addPlacement(user.sub, id, dto) as unknown;
  }

  @Patch(':saleId/placements/:placementId')
  async updatePlacement(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: UpdateTelegramAdSalePlacementDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.updatePlacement(
      user.sub,
      saleId,
      placementId,
      dto,
    ) as unknown;
  }

  @Post(':id/reserve')
  async reserve(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ReserveTelegramAdSaleDto,
  ) {
    await this.access.requireSale(user.sub, id, 'edit');
    return this.service.reserveSale(user.sub, id, dto) as unknown;
  }

  @Post(':id/confirm')
  async confirm(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.access.requireSale(user.sub, id, 'edit');
    return this.service.confirmSale(user.sub, id) as unknown;
  }

  @Post(':id/cancel')
  async cancel(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.access.requireSale(user.sub, id, 'edit');
    return this.service.cancelSale(user.sub, id) as unknown;
  }

  @Post(':saleId/placements/:placementId/managed-post')
  async createManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: CreatePlacementManagedPostDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.createManagedPostFromPlacement(
      user.sub,
      saleId,
      placementId,
      dto,
    );
  }

  @Post(':saleId/placements/:placementId/attach-managed-post')
  async attachManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: AttachPlacementManagedPostDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.attachManagedPost(
      user.sub,
      saleId,
      placementId,
      dto,
      this.access.placementEditFence(user.sub, saleId, placementId),
    ) as unknown;
  }

  @Post(':saleId/placements/:placementId/detach-managed-post')
  async detachManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto?: DetachPlacementManagedPostDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.detachManagedPost(
      user.sub,
      saleId,
      placementId,
      dto?.expectedUpdatedAt,
      this.access.placementEditFence(user.sub, saleId, placementId),
    ) as unknown;
  }

  @Post(':saleId/placements/:placementId/schedule')
  async schedulePlacement(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: SchedulePlacementDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.schedulePlacement(
      user.sub,
      saleId,
      placementId,
      dto,
    ) as unknown;
  }

  @Post(':saleId/recreate-scheduled-posts-via-bot')
  async recreateScheduledPostsViaBot(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.recreateScheduledPostsViaBot(
      user.sub,
      saleId,
    ) as unknown;
  }

  @Post(':saleId/schedule')
  async scheduleSale(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Body() dto: ScheduleSaleDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.scheduleSale(user.sub, saleId, dto);
  }

  @Post(':saleId/placements/:placementId/publish')
  async publishPlacement(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: PublishPlacementDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.publishPlacement(
      user.sub,
      saleId,
      placementId,
      dto,
    ) as unknown;
  }

  @Post(':saleId/placements/:placementId/reconcile-published')
  async reconcilePublishedPlacement(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.reconcilePublishedPlacement(
      user.sub,
      saleId,
      placementId,
    ) as unknown;
  }

  @Post(':saleId/placements/:placementId/reschedule')
  async reschedulePlacement(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: ReschedulePlacementDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.reschedulePlacement(
      user.sub,
      saleId,
      placementId,
      dto,
    ) as unknown;
  }

  @Post(':saleId/placements/:placementId/cancel')
  async cancelPlacement(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: CancelPlacementDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.cancelPlacement(
      user.sub,
      saleId,
      placementId,
      dto,
    ) as unknown;
  }

  @Post(':saleId/cancel-publications')
  async cancelSalePublications(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Res() response: Response,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.streamResponse.stream(response, {
      eventPrefix: 'telegram_ad_sales.delete_publications',
      persistLifecycleLogs: false,
      action: (onProgress, signal) =>
        this.service.cancelSalePublications(
          user.sub,
          saleId,
          onProgress,
          signal,
        ),
    });
  }

  @Post(':saleId/placements/:placementId/complete-permanent')
  async completePermanentPlacement(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: CompletePermanentPlacementDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.completePermanentPlacement(
      user.sub,
      saleId,
      placementId,
      dto,
    ) as unknown;
  }

  @Post(':saleId/placements/:placementId/retry-deletion')
  async retryDeletion(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: RetryPlacementDeletionDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.retryDeletion(
      user.sub,
      saleId,
      placementId,
      dto,
    ) as unknown;
  }

  @Post(':saleId/reconcile')
  async reconcileSale(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    return this.service.reconcileSale(user.sub, saleId) as unknown;
  }

  @Get(':saleId/metrics')
  async saleMetrics(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
  ) {
    await this.access.requireSale(user.sub, saleId, 'view');
    return this.service.saleMetrics(user.sub, saleId);
  }
}

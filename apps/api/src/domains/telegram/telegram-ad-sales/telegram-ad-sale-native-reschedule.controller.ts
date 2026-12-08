import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsDateString } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramLocalRescheduleCommandDto } from '../telegram-channels/telegram-local-reschedule.controller';
import { TelegramNativeRescheduleService } from '../telegram-channels/telegram-native-reschedule.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdSaleNativeReschedulePort } from './telegram-ad-sale-native-reschedule.port';

export class TelegramAdSaleNativeRescheduleCommandDto extends TelegramLocalRescheduleCommandDto {
  @IsDateString({ strict: true }) expectedPlacementRevision!: string;
  @IsDateString({ strict: true }) originalPlacementScheduledAt!: string;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/:saleId')
export class TelegramAdSaleNativeRescheduleController {
  constructor(
    private readonly access: TelegramAdSalesHttpAuthorizationService,
    private readonly schedules: TelegramNativeRescheduleService,
    private readonly placement: TelegramAdSaleNativeReschedulePort,
  ) {}
  @Post('placements/:placementId/native-reschedule/:channelId/:postId')
  @HttpCode(202)
  async admit(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Body() input: TelegramAdSaleNativeRescheduleCommandDto,
  ) {
    await this.access.requireSale(user.sub, saleId, 'edit');
    const scope = {
      adSaleId: saleId,
      adSalePlacementId: placementId,
      expectedPlacementRevision: new Date(input.expectedPlacementRevision),
      originalPlacementScheduledAt: new Date(
        input.originalPlacementScheduledAt,
      ),
    };
    return this.schedules.admit(user.sub, channelId, postId, input, {
      ...scope,
      prepare: (tx, context) =>
        this.placement.prepareAdmission(tx, { ...context, ...scope }),
    });
  }
  @Get('native-reschedule')
  @Header('Cache-Control', 'private, no-store')
  async list(@CurrentUser() user:JwtUser,@Param('saleId') saleId:string) {
    await this.access.requireSale(user.sub,saleId,'view');
    return this.schedules.listAdSale(user.sub,saleId);
  }
  @Get('native-reschedule/:commandId')
  @Header('Cache-Control','private, no-store')
  async detail(@CurrentUser() user:JwtUser,@Param('saleId') saleId:string,@Param('commandId') commandId:string) {
    await this.access.requireSale(user.sub,saleId,'view');
    return this.schedules.detailAdSale(user.sub,saleId,commandId);
  }
  @Post('native-reschedule/:commandId/cancel')
  @HttpCode(200)
  async cancel(@CurrentUser() user:JwtUser,@Param('saleId') saleId:string,@Param('commandId') commandId:string) {
    await this.access.requireSale(user.sub,saleId,'edit');
    return this.schedules.cancelAdSale(user.sub,saleId,commandId);
  }
}

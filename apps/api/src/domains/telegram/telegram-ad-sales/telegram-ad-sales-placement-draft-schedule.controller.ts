import { wakeAfterDurableAdmission } from '../../../common/wake-after-durable-admission';
import { TelegramAdSalesPlacementNativePublicationService } from './telegram-ad-sales-placement-native-publication.service';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsISO8601,
  IsNotEmpty,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import type { TelegramAdSalePlacementDraftScheduleRequest } from '@telegram-system/shared';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { adSalesPlacementDraftScheduleEnabled } from '../../../config/deployment-config';
import { CreatePlacementManagedPostDto } from './dto';
import { TelegramAdSalesPlacementDraftScheduleAdmissionService } from './telegram-ad-sales-placement-draft-schedule-admission.service';
import { TelegramAdSalesPlacementDraftScheduleWorker } from './telegram-ad-sales-placement-draft-schedule-worker.service';

class CreateDraftScheduleOperationDto implements TelegramAdSalePlacementDraftScheduleRequest {
  @IsUUID('4') clientCommandId!: string;
  @IsISO8601({ strict: true, strictSeparator: true })
  expectedUpdatedAt!: string;
  @IsISO8601({ strict: true, strictSeparator: true }) expectedBookedAt!: string;
  @IsString() @IsNotEmpty() expectedChannelId!: string;

  @IsDefined()
  @ValidateNested()
  @Type(() => CreatePlacementManagedPostDto)
  draft!: CreatePlacementManagedPostDto;
}

@UseGuards(JwtAuthGuard)
@Controller(
  'telegram-ad-sales/:saleId/placements/:placementId/draft-schedule-operations',
)
export class TelegramAdSalesPlacementDraftScheduleController {
  constructor(
    private readonly operations: TelegramAdSalesPlacementDraftScheduleAdmissionService,
    private readonly worker: TelegramAdSalesPlacementDraftScheduleWorker,
    private readonly nativePublication: TelegramAdSalesPlacementNativePublicationService,
  ) {}

  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  async admit(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() input: CreateDraftScheduleOperationDto,
  ) {
    if (!adSalesPlacementDraftScheduleEnabled())
      throw new ServiceUnavailableException(
        'Placement draft and schedule admission is unavailable.',
      );
    const receipt = await wakeAfterDurableAdmission(
      () => this.operations.admit(user.sub, saleId, placementId, input),
      () => this.worker.wake(),
    );
    return receipt;
  }

  @Get(':commandId')
  @Header('Cache-Control', 'private, no-store')
  get(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Param('commandId', new ParseUUIDPipe({ version: '4' })) commandId: string,
  ) {
    return this.operations.get(user.sub, saleId, placementId, commandId);
  }

  @Post(':commandId/check')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  check(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Param('commandId', new ParseUUIDPipe({ version: '4' })) commandId: string,
  ) {
    return this.operations.check(user.sub, saleId, placementId, commandId);
  }
  @Post(':commandId/publication-check')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  publicationCheck(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Param('commandId', new ParseUUIDPipe({ version: '4' })) commandId: string,
  ) {
    return this.nativePublication.check(
      user.sub,
      saleId,
      placementId,
      commandId.toLowerCase(),
    );
  }
}

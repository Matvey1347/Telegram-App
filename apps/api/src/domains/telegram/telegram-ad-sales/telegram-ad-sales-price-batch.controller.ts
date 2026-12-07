import { wakeAfterDurableAdmission } from '../../../common/wake-after-durable-admission';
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
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import type { TelegramAdSalePriceBatchRequest } from '@telegram-system/shared';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { adSalesPlacementPriceBatchEnabled } from '../../../config/deployment-config';
import { TelegramAdSalesPriceBatchAdmissionService } from './telegram-ad-sales-price-batch-admission.service';
import { TelegramAdSalesPriceBatchWorker } from './telegram-ad-sales-price-batch-worker.service';

class PriceBatchPlacementDto {
  @IsString() @IsNotEmpty() placementId!: string;
  @IsISO8601({ strict: true, strictSeparator: true })
  expectedUpdatedAt!: string;
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  agreedPrice!: number;
}

class PriceBatchRequestDto implements TelegramAdSalePriceBatchRequest {
  @IsUUID('4') clientCommandId!: string;
  @IsISO8601({ strict: true, strictSeparator: true })
  expectedSaleUpdatedAt!: string;
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PriceBatchPlacementDto)
  placements!: PriceBatchPlacementDto[];
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/:saleId/price-batch-operations')
export class TelegramAdSalesPriceBatchController {
  constructor(
    private readonly operations: TelegramAdSalesPriceBatchAdmissionService,
    private readonly worker: TelegramAdSalesPriceBatchWorker,
  ) {}

  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  async admit(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Body() body: PriceBatchRequestDto,
  ) {
    if (!adSalesPlacementPriceBatchEnabled())
      throw new ServiceUnavailableException(
        'Price batch admission is unavailable.',
      );
    const receipt = await wakeAfterDurableAdmission(
      () => this.operations.admit(user.sub, saleId, body),
      () => this.worker.wake(),
    );
    return receipt;
  }

  @Get(':commandId')
  @Header('Cache-Control', 'private, no-store')
  get(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('commandId', new ParseUUIDPipe({ version: '4' })) commandId: string,
  ) {
    return this.operations.get(user.sub, saleId, commandId);
  }

  @Post(':commandId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async cancel(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('commandId', new ParseUUIDPipe({ version: '4' })) commandId: string,
  ) {
    const receipt = await this.operations.cancel(user.sub, saleId, commandId);
    this.worker.wake();
    return receipt;
  }
}

import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsDefined, IsUUID, ValidateNested } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { UpdateTelegramAdSalePlacementDto } from './dto';
import { TelegramAdSalesPlacementEditReceiptsService } from './telegram-ad-sales-placement-edit-receipts.service';

class PlacementEditReceiptDto {
  @IsUUID('4') clientCommandId!: string;

  @IsDefined()
  @ValidateNested()
  @Type(() => UpdateTelegramAdSalePlacementDto)
  edit!: UpdateTelegramAdSalePlacementDto;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/:saleId/placements/:placementId/edit-receipts')
export class TelegramAdSalesPlacementEditReceiptsController {
  constructor(
    private readonly receipts: TelegramAdSalesPlacementEditReceiptsService,
  ) {}

  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  edit(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Body() dto: PlacementEditReceiptDto,
  ) {
    return this.receipts.edit(
      user.sub,
      saleId,
      placementId,
      dto.clientCommandId,
      dto.edit,
    );
  }

  @Get(':clientCommandId')
  @Header('Cache-Control', 'private, no-store')
  get(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
    @Param('clientCommandId', new ParseUUIDPipe({ version: '4' }))
    clientCommandId: string,
  ) {
    return this.receipts.get(user.sub, saleId, placementId, clientCommandId);
  }
}

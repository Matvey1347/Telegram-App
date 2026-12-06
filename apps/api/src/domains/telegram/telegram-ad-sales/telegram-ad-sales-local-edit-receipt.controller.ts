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
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { adSalesLocalEditReceiptEnabled } from '../../../config/deployment-config';
import { TelegramAdSalesLocalEditReceiptService } from './telegram-ad-sales-local-edit-receipt.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/:saleId/local-edit-receipts')
export class TelegramAdSalesLocalEditReceiptController {
  constructor(
    private readonly receipts: TelegramAdSalesLocalEditReceiptService,
  ) {}
  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  edit(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Body() input: unknown,
  ) {
    if (!adSalesLocalEditReceiptEnabled())
      throw new ServiceUnavailableException(
        'Local edit receipt admission is unavailable.',
      );
    return this.receipts.edit(user.sub, saleId, input);
  }
  @Get(':commandId')
  @Header('Cache-Control', 'private, no-store')
  get(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('commandId', new ParseUUIDPipe({ version: '4' })) commandId: string,
  ) {
    return this.receipts.get(user.sub, saleId, commandId);
  }
}

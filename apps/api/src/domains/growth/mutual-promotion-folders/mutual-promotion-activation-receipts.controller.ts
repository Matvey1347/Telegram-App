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
import { IsUUID } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { MutualPromotionActivationService } from './mutual-promotion-activation.service';
import { MutualPromotionActivationReceiptsService } from './mutual-promotion-activation-receipts.service';

class AdmitFolderActivationDto {
  @IsUUID('4')
  clientCommandId!: string;
}

@UseGuards(JwtAuthGuard)
@Controller('mutual-promotion-folders')
export class MutualPromotionActivationReceiptsController {
  constructor(
    private readonly activation: MutualPromotionActivationService,
    private readonly receipts: MutualPromotionActivationReceiptsService,
  ) {}

  @Post(':id/activation-operations')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  admit(
    @CurrentUser() user: JwtUser,
    @Param('id') folderId: string,
    @Body() input: AdmitFolderActivationDto,
  ) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local runtime cannot process production Folder promotions.',
      );
    return this.activation.admit(user.sub, folderId, input.clientCommandId);
  }

  @Get('activation-operations')
  @Header('Cache-Control', 'private, no-store')
  history(@CurrentUser() user: JwtUser) {
    return this.receipts.history(user.sub);
  }

  @Get('activation-operations/:operationId')
  @Header('Cache-Control', 'private, no-store')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('operationId', new ParseUUIDPipe({ version: '4' }))
    operationId: string,
  ) {
    return this.receipts.detail(user.sub, operationId);
  }
}

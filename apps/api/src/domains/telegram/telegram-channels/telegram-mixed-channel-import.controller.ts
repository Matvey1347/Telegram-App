import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { ImportMixedTelegramChannelsOperationDto } from './dto';
import { TelegramMixedChannelImportService } from './telegram-mixed-channel-import.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/mixed-import-operations')
export class TelegramMixedChannelImportController {
  constructor(private readonly imports: TelegramMixedChannelImportService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  admit(
    @CurrentUser() user: JwtUser,
    @Body() input: ImportMixedTelegramChannelsOperationDto,
  ) {
    return this.imports.admit(user.sub, input);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() user: JwtUser) {
    return this.imports.list(user.sub);
  }

  @Get(':operationId')
  @Header('Cache-Control', 'no-store')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('operationId') operationId: string,
  ) {
    return this.imports.detail(user.sub, operationId);
  }

  @Post(':operationId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: JwtUser,
    @Param('operationId') operationId: string,
  ) {
    return this.imports.cancel(user.sub, operationId);
  }
}

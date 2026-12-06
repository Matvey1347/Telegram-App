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
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { TelegramPostBatchDispatchOperationDto } from './telegram-post-batch.dto';
import { TelegramPostBatchDispatchOperationsService } from './telegram-post-batch-dispatch-operations.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-post-batches/dispatch-operations')
export class TelegramPostBatchDispatchOperationsController {
  constructor(
    private readonly operations: TelegramPostBatchDispatchOperationsService,
  ) {}

  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  admit(
    @CurrentUser() user: JwtUser,
    @Body() dto: TelegramPostBatchDispatchOperationDto,
  ) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local runtime cannot process publication batches',
      );
    return this.operations.admit(user.sub, dto);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  history(@CurrentUser() user: JwtUser) {
    return this.operations.history(user.sub);
  }

  @Get(':operationId')
  @Header('Cache-Control', 'private, no-store')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('operationId', new ParseUUIDPipe({ version: '4' }))
    operationId: string,
  ) {
    return this.operations.detail(user.sub, operationId);
  }
}

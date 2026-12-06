import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { TelegramDraftImportOperationsService } from './telegram-draft-import-operations.service';
import {
  TelegramDraftImportAdmissionDto,
  TelegramUnifiedImportDto,
} from './telegram-unified-import.dto';
import { TelegramUnifiedImportService } from './telegram-unified-import.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:channelId/unified-import')
export class TelegramUnifiedImportController {
  constructor(
    private readonly service: TelegramUnifiedImportService,
    private readonly streams: StreamResponseService,
    private readonly draftOperations: TelegramDraftImportOperationsService,
  ) {}

  @Post('preview')
  preview(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Body() dto: TelegramUnifiedImportDto,
  ) {
    return this.service.preview(user.sub, channelId, dto);
  }

  @Post('apply-stream')
  applyStream(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Headers('x-manifest-hash') manifestHash: string,
    @Body() dto: TelegramUnifiedImportDto,
    @Res() response: Response,
  ) {
    return this.streams.stream(response, {
      eventPrefix: 'telegram_channel.unified_import.apply',
      action: (onProgress, signal) =>
        this.service.apply(
          user.sub,
          channelId,
          dto,
          manifestHash,
          onProgress,
          signal,
        ),
    });
  }

  @Post('draft-operations')
  @HttpCode(HttpStatus.ACCEPTED)
  admitDraftImport(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Body() input: TelegramDraftImportAdmissionDto,
  ) {
    return this.draftOperations.admit(user.sub, channelId, input);
  }

  @Get('draft-operations')
  @Header('Cache-Control', 'private, no-store')
  listDraftImports(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
  ) {
    return this.draftOperations.list(user.sub, channelId);
  }

  @Get('draft-operations/:operationId')
  @Header('Cache-Control', 'private, no-store')
  draftImport(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('operationId') operationId: string,
  ) {
    return this.draftOperations.detail(user.sub, channelId, operationId);
  }

  @Post('draft-operations/:operationId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelDraftImport(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('operationId') operationId: string,
  ) {
    return this.draftOperations.cancel(user.sub, channelId, operationId);
  }
}

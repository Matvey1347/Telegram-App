import {
  Body,
  Controller,
  Get,
  Header,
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
import {
  ImportPrivateTelegramChannelOperationDto,
  ImportPublicTelegramChannelsOperationDto,
  ImportTelegramChannelDto,
  ImportTelegramChannelsBatchDto,
} from './dto';
import { TelegramChannelImportService } from './telegram-channel-import.service';
import { TelegramPublicChannelImportOperationsService } from './telegram-public-channel-import-operations.service';
import { TelegramPrivateChannelImportOperationsService } from './telegram-private-channel-import-operations.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramChannelImportController {
  constructor(
    private readonly imports: TelegramChannelImportService,
    private readonly streamResponse: StreamResponseService,
    private readonly publicImports: TelegramPublicChannelImportOperationsService,
    private readonly privateImports: TelegramPrivateChannelImportOperationsService,
  ) {}

  @Post('import')
  import(@CurrentUser() user: JwtUser, @Body() dto: ImportTelegramChannelDto) {
    return this.imports.importChannel(user.sub, dto);
  }

  @Post('import-stream')
  importStream(
    @CurrentUser() user: JwtUser,
    @Body() dto: ImportTelegramChannelDto,
    @Res() response: Response,
  ) {
    return this.streamResponse.stream(response, {
      eventPrefix: 'telegram_channel.import_stream',
      action: (onProgress) =>
        this.imports.importChannel(user.sub, dto, onProgress as never),
    });
  }

  @Post('import-batch-stream')
  importBatchStream(
    @CurrentUser() user: JwtUser,
    @Body() dto: ImportTelegramChannelsBatchDto,
    @Res() response: Response,
  ) {
    return this.streamResponse.stream(response, {
      eventPrefix: 'telegram_channel.import_batch_stream',
      action: (onProgress) =>
        this.imports.importChannels(user.sub, dto.inputs, onProgress as never),
    });
  }

  @Post('import-operations')
  @HttpCode(HttpStatus.ACCEPTED)
  admitPublicImport(
    @CurrentUser() user: JwtUser,
    @Body() input: ImportPublicTelegramChannelsOperationDto,
  ) {
    return this.publicImports.admit(user.sub, input);
  }

  @Get('import-operations')
  @Header('Cache-Control', 'private, no-store')
  listPublicImports(@CurrentUser() user: JwtUser) {
    return this.publicImports.list(user.sub);
  }

  @Get('import-operations/:operationId')
  @Header('Cache-Control', 'private, no-store')
  publicImport(
    @CurrentUser() user: JwtUser,
    @Param('operationId') operationId: string,
  ) {
    return this.publicImports.detail(user.sub, operationId);
  }

  @Post('import-operations/:operationId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelPublicImport(
    @CurrentUser() user: JwtUser,
    @Param('operationId') operationId: string,
  ) {
    return this.publicImports.cancel(user.sub, operationId);
  }

  @Post('private-import-operations')
  @HttpCode(HttpStatus.ACCEPTED)
  admitPrivateImport(
    @CurrentUser() user: JwtUser,
    @Body() input: ImportPrivateTelegramChannelOperationDto,
  ) {
    return this.privateImports.admit(user.sub, input);
  }

  @Get('private-import-operations')
  @Header('Cache-Control', 'private, no-store')
  listPrivateImports(@CurrentUser() user: JwtUser) {
    return this.privateImports.list(user.sub);
  }

  @Get('private-import-operations/:operationId')
  @Header('Cache-Control', 'private, no-store')
  privateImport(
    @CurrentUser() user: JwtUser,
    @Param('operationId') operationId: string,
  ) {
    return this.privateImports.detail(user.sub, operationId);
  }

  @Post('private-import-operations/:operationId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelPrivateImport(
    @CurrentUser() user: JwtUser,
    @Param('operationId') operationId: string,
  ) {
    return this.privateImports.cancel(user.sub, operationId);
  }

  @Post('private-import-operations/:operationId/check')
  @HttpCode(HttpStatus.OK)
  checkPrivateImport(
    @CurrentUser() user: JwtUser,
    @Param('operationId') operationId: string,
  ) {
    return this.privateImports.check(user.sub, operationId);
  }
}

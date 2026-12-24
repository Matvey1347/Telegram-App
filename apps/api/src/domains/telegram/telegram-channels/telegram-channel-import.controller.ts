import { Body, Controller, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  ImportTelegramChannelDto,
  ImportTelegramChannelsBatchDto,
} from './dto';
import { TelegramChannelImportService } from './telegram-channel-import.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramChannelImportController {
  constructor(
    private readonly imports: TelegramChannelImportService,
    private readonly streamResponse: StreamResponseService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Post('import')
  async import(
    @CurrentUser() user: JwtUser,
    @Body() dto: ImportTelegramChannelDto,
  ) {
    await this.authorization.require(user.sub, 'channels.create');
    return this.imports.importChannel(user.sub, dto);
  }

  @Post('import-stream')
  async importStream(
    @CurrentUser() user: JwtUser,
    @Body() dto: ImportTelegramChannelDto,
    @Res() response: Response,
  ) {
    await this.authorization.require(user.sub, 'channels.create');
    return this.streamResponse.stream(response, {
      eventPrefix: 'telegram_channel.import_stream',
      action: (onProgress) =>
        this.imports.importChannel(user.sub, dto, onProgress as never),
    });
  }

  @Post('import-batch-stream')
  async importBatchStream(
    @CurrentUser() user: JwtUser,
    @Body() dto: ImportTelegramChannelsBatchDto,
    @Res() response: Response,
  ) {
    await this.authorization.require(user.sub, 'channels.create');
    return this.streamResponse.stream(response, {
      eventPrefix: 'telegram_channel.import_batch_stream',
      action: (onProgress) =>
        this.imports.importChannels(user.sub, dto.inputs, onProgress as never),
    });
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  ImportTelegramCustomEmojiPackDto,
  ResolveTelegramCustomEmojiDocumentsDto,
} from './telegram-custom-emoji.dto';
import { TelegramCustomEmojiService } from './telegram-custom-emoji.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-custom-emoji-packs')
export class TelegramCustomEmojiController {
  constructor(
    private readonly service: TelegramCustomEmojiService,
    private readonly streams: StreamResponseService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}
  @Get() list(@CurrentUser() user: JwtUser) {
    return this.service.list(user.sub);
  }
  @Post('import') async import(
    @CurrentUser() user: JwtUser,
    @Body() dto: ImportTelegramCustomEmojiPackDto,
  ) {
    await this.authorization.requireWriter(user.sub);
    return this.service.importPack(user.sub, { source: dto.source });
  }
  @Post(':packId/refresh') async refresh(
    @CurrentUser() user: JwtUser,
    @Param('packId') packId: string,
  ) {
    await this.authorization.requireWriter(user.sub);
    return this.service.refreshPack(user.sub, packId);
  }
  @Post('resolve') resolveDocuments(
    @CurrentUser() user: JwtUser,
    @Body() dto: ResolveTelegramCustomEmojiDocumentsDto,
    @Res() res: Response,
  ) {
    return this.streams.stream(res, {
      eventPrefix: 'telegram_custom_emoji.resolve',
      persistLifecycleLogs: false,
      action: (onProgress, signal) =>
        this.service.resolveDocuments(
          user.sub,
          dto.documentIds,
          onProgress,
          signal,
        ),
    });
  }
  @Delete(':packId') async detach(
    @CurrentUser() user: JwtUser,
    @Param('packId') packId: string,
  ) {
    await this.authorization.requireWriter(user.sub);
    return this.service.deletePack(user.sub, packId);
  }
}

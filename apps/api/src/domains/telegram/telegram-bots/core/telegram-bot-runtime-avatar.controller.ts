import { Controller, Get, Param, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentUser,
  type JwtUser,
} from '../../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../../common/jwt-auth.guard';
import { WorkspaceService } from '../../../../common/workspace.service';
import { TelegramBotProfileService } from './telegram-bot-profile.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-bot-runtime-avatars')
export class TelegramBotRuntimeAvatarController {
  constructor(
    private readonly profiles: TelegramBotProfileService,
    private readonly workspaces: WorkspaceService,
  ) {}

  @Get(':runtimeId')
  async avatar(
    @Param('runtimeId') runtimeId: string,
    @CurrentUser() user: JwtUser,
    @Res() response: Response,
  ) {
    const workspaceId = await this.workspaces.resolveWorkspaceIdForUser(
      user.sub,
    );
    const avatar = await this.profiles.avatar(runtimeId, workspaceId);
    response.setHeader('Content-Type', avatar.contentType);
    response.setHeader('Cache-Control', 'private, no-store');
    response.send(avatar.bytes);
  }
}

import { Controller, Param, Post, UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { ChannelAvatarEmojiService } from './channel-avatar-emoji.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:id/avatar-emoji')
export class ChannelAvatarEmojiController {
  constructor(
    private readonly emojis: ChannelAvatarEmojiService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}
  @Post('refresh') async refresh(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.emojis.refresh(user.sub, id);
  }
  @Post('restore') async restore(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.emojis.restore(user.sub, id);
  }
}

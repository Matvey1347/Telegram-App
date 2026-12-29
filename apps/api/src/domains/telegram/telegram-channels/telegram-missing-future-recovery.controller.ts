import { Controller, Param, Post, UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramMissingFutureRecoveryService } from './telegram-missing-future-recovery';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramMissingFutureRecoveryController {
  constructor(
    private readonly recovery: TelegramMissingFutureRecoveryService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Post(':channelId/managed-posts/:postId/recover-missing-to-bot')
  async recover(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.schedule');
    await this.recovery.recover(user.sub, channelId, postId);
    return { ok: true };
  }
}

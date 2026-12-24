import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser, type JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramAiPostingRhythmService } from './telegram-ai-posting-rhythm.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:id/ai-posting/rhythm')
export class TelegramAiPostingRhythmController {
  constructor(
    private readonly rhythm: TelegramAiPostingRhythmService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Get()
  suggest(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.rhythm.suggest(user.sub, id);
  }

  @Post('apply')
  async apply(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.rhythm.apply(user.sub, id);
  }
}

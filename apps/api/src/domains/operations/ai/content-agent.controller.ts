import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  ContentAgentAdviseDto,
  ContentAgentCheckDraftDto,
  ContentAgentGenerateDraftDto,
} from './content-agent.dto';
import { ContentAgentService } from './content-agent.service';

/** Advice-only entry for the content agent: nothing here publishes or schedules a post. */
@UseGuards(JwtAuthGuard)
@Controller('operations/ai/agents/content')
export class ContentAgentController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly agent: ContentAgentService,
  ) {}

  private async workspaceFor(userId: string, telegramChannelId: string) {
    const access = await this.authorization.require(
      userId,
      'operations.manageAi',
    );
    await this.agent.assertChannelInWorkspace(
      access.workspaceId,
      telegramChannelId,
    );
    return access.workspaceId;
  }

  @Post('advise') async advise(
    @CurrentUser() user: JwtUser,
    @Body() input: ContentAgentAdviseDto,
  ) {
    const workspaceId = await this.workspaceFor(
      user.sub,
      input.telegramChannelId,
    );
    return this.agent.advise(workspaceId, input.telegramChannelId);
  }

  @Post('check-draft') async checkDraft(
    @CurrentUser() user: JwtUser,
    @Body() input: ContentAgentCheckDraftDto,
  ) {
    const workspaceId = await this.workspaceFor(
      user.sub,
      input.telegramChannelId,
    );
    return this.agent.checkDraft(workspaceId, input.telegramChannelId, {
      text: input.text,
      hasMedia: input.hasMedia,
      scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : undefined,
    });
  }

  @Post('generate-draft') async generateDraft(
    @CurrentUser() user: JwtUser,
    @Body() input: ContentAgentGenerateDraftDto,
  ) {
    const workspaceId = await this.workspaceFor(
      user.sub,
      input.telegramChannelId,
    );
    return this.agent.generateDraft(
      user.sub,
      workspaceId,
      input.telegramChannelId,
      input.topic,
    );
  }
}

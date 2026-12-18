import {
  Body,
  Controller,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  ContentAgentAdviseDto,
  ContentAgentCheckDraftDto,
} from './content-agent.dto';
import { ContentAgentService } from './content-agent.service';

/** Advice-only entry for the content agent: nothing here publishes or schedules a post. */
@UseGuards(JwtAuthGuard)
@Controller('operations/ai/agents/content')
export class ContentAgentController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly prisma: PrismaService,
    private readonly agent: ContentAgentService,
  ) {}

  private async workspaceFor(userId: string, telegramChannelId: string) {
    const access = await this.authorization.require(
      userId,
      'operations.manageAi',
    );
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: telegramChannelId, workspaceId: access.workspaceId },
      select: { id: true },
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');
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
}

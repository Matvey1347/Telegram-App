import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { AgentControlService } from './agent-control.service';
import { requireAgentOwner } from './agent-owner';

class AgentSwitchDto {
  @IsBoolean() enabled!: boolean;
}
class AgentStopDto {
  @IsBoolean() stopped!: boolean;
}
class AgentRunDto {
  @IsOptional() @IsString() @MaxLength(64) subjectKey?: string;
  @IsOptional() @IsBoolean() dryRun?: boolean;
}
class AgentReportGroupDto {
  /** The connected group as the owner sees it; null returns to the usual delivery. */
  @ValidateIf(({ chatId }: AgentReportGroupDto) => chatId !== null)
  @IsString()
  @MaxLength(64)
  chatId!: string | null;
}

@UseGuards(JwtAuthGuard)
@Controller('operations/agents')
export class AgentsController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly agents: AgentControlService,
  ) {}

  private async manage(userId: string) {
    const access = await this.authorization.require(
      userId,
      'operations.manageAi',
    );
    return {
      workspaceId: access.workspaceId,
      viewer: { canManage: true, isOwner: access.isOwner },
    };
  }

  @Get() async overview(@CurrentUser() user: JwtUser) {
    const canManage = await this.authorization.can(
      user.sub,
      'operations.manageAi',
    );
    // Whoever may switch agents may also see them.
    const access = await this.authorization.require(
      user.sub,
      canManage ? 'operations.manageAi' : 'operations.viewAiUsage',
    );
    return this.agents.overview(access.workspaceId, {
      canManage,
      isOwner: access.isOwner,
    });
  }

  @Post('stop') @HttpCode(200) async stop(
    @CurrentUser() user: JwtUser,
    @Body() input: AgentStopDto,
  ) {
    const { workspaceId, viewer } = await this.manage(user.sub);
    await this.agents.setStopped(workspaceId, input.stopped, user.sub);
    return this.agents.overview(workspaceId, viewer);
  }

  /** Reports hold money and clients, so only the owner decides who reads them. */
  @Post('report-group') @HttpCode(200) async reportGroup(
    @CurrentUser() user: JwtUser,
    @Body() input: AgentReportGroupDto,
  ) {
    const workspaceId = await requireAgentOwner(this.authorization, user.sub);
    await this.agents.chooseReportGroup(workspaceId, input.chatId);
    return this.agents.overview(workspaceId, {
      canManage: true,
      isOwner: true,
    });
  }

  @Post('changes/:id/revert') @HttpCode(200) async revert(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    const { workspaceId, viewer } = await this.manage(user.sub);
    await this.agents.revert(workspaceId, id, user.sub, viewer);
    return this.agents.overview(workspaceId, viewer);
  }

  @Post(':key/enabled') @HttpCode(200) async enabled(
    @CurrentUser() user: JwtUser,
    @Param('key') key: string,
    @Body() input: AgentSwitchDto,
  ) {
    const { workspaceId, viewer } = await this.manage(user.sub);
    this.agents.assertVisible(key, viewer);
    await this.agents.setEnabled(workspaceId, key, input.enabled, user.sub);
    return this.agents.overview(workspaceId, viewer);
  }

  @Post(':key/run') @HttpCode(200) async run(
    @CurrentUser() user: JwtUser,
    @Param('key') key: string,
    @Body() input: AgentRunDto,
  ) {
    const { workspaceId, viewer } = await this.manage(user.sub);
    this.agents.assertVisible(key, viewer);
    await this.agents.requestRun(workspaceId, key, input);
    return this.agents.overview(workspaceId, viewer);
  }
}

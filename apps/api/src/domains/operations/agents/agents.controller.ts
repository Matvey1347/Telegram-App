import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { AgentControlService } from './agent-control.service';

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
    return access.workspaceId;
  }

  private async managedOverview(workspaceId: string) {
    return this.agents.overview(workspaceId, true);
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
    return this.agents.overview(access.workspaceId, canManage);
  }

  @Post('stop') @HttpCode(200) async stop(
    @CurrentUser() user: JwtUser,
    @Body() input: AgentStopDto,
  ) {
    const workspaceId = await this.manage(user.sub);
    await this.agents.setStopped(workspaceId, input.stopped, user.sub);
    return this.managedOverview(workspaceId);
  }

  @Post('changes/:id/revert') @HttpCode(200) async revert(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    const workspaceId = await this.manage(user.sub);
    await this.agents.revert(workspaceId, id, user.sub);
    return this.managedOverview(workspaceId);
  }

  @Post(':key/enabled') @HttpCode(200) async enabled(
    @CurrentUser() user: JwtUser,
    @Param('key') key: string,
    @Body() input: AgentSwitchDto,
  ) {
    const workspaceId = await this.manage(user.sub);
    await this.agents.setEnabled(workspaceId, key, input.enabled, user.sub);
    return this.managedOverview(workspaceId);
  }

  @Post(':key/run') @HttpCode(200) async run(
    @CurrentUser() user: JwtUser,
    @Param('key') key: string,
    @Body() input: AgentRunDto,
  ) {
    const workspaceId = await this.manage(user.sub);
    await this.agents.requestRun(workspaceId, key, input);
    return this.managedOverview(workspaceId);
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { AgentPlanDecision } from '@telegram-system/shared';
import { IsIn } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { requireLeadOwner } from './lead-agent-owner';
import { LeadAgentPlanService } from './lead-agent-plan.service';

class PlanDecisionDto {
  @IsIn(['ACCEPT', 'REJECT', 'DONE']) decision!: AgentPlanDecision;
}

@UseGuards(JwtAuthGuard)
@Controller('operations/agents/lead/plan')
export class LeadAgentPlanController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly plan: LeadAgentPlanService,
  ) {}

  @Get() async list(@CurrentUser() user: JwtUser) {
    const workspaceId = await requireLeadOwner(this.authorization, user.sub);
    return { items: await this.plan.items(workspaceId) };
  }

  @Post(':id') @HttpCode(200) async decide(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() { decision }: PlanDecisionDto,
  ) {
    const workspaceId = await requireLeadOwner(this.authorization, user.sub);
    await this.plan.decide(workspaceId, user.sub, id, decision);
    return { items: await this.plan.items(workspaceId) };
  }
}

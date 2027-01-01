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
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { requireAgentOwner } from '../agents/agent-owner';
import { PlanDecisionDto } from '../agents/agent-plan.dto';
import { SalesAgentPlanService } from './sales-agent-plan.service';

@UseGuards(JwtAuthGuard)
@Controller('operations/agents/sales/plan')
export class SalesAgentPlanController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly plan: SalesAgentPlanService,
  ) {}

  @Get() async list(@CurrentUser() user: JwtUser) {
    const workspaceId = await requireAgentOwner(this.authorization, user.sub);
    return { items: await this.plan.items(workspaceId) };
  }

  @Post(':id') @HttpCode(200) async decide(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() { decision }: PlanDecisionDto,
  ) {
    const workspaceId = await requireAgentOwner(this.authorization, user.sub);
    await this.plan.decide(workspaceId, user.sub, id, decision);
    return { items: await this.plan.items(workspaceId) };
  }
}

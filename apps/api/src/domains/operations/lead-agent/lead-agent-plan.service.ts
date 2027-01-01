import { Injectable } from '@nestjs/common';
import { AgentPlanService } from '../agents/agent-plan.service';
import { AgentControlService } from '../agents/agent-control.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { LEAD_AGENT } from './lead-agent-snapshot';

@Injectable()
export class LeadAgentPlanService extends AgentPlanService {
  protected readonly agentKey = LEAD_AGENT;

  constructor(prisma: PrismaService, control: AgentControlService) {
    super(prisma, control);
  }
}

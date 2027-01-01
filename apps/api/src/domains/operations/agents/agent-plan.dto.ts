import type { AgentPlanDecision } from '@telegram-system/shared';
import { IsIn } from 'class-validator';

export class PlanDecisionDto {
  @IsIn(['ACCEPT', 'REJECT', 'DONE']) decision!: AgentPlanDecision;
}

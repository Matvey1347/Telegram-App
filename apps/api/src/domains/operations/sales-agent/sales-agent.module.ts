import { Module, type OnModuleInit } from '@nestjs/common';
import { AgentRegistry } from '../agents/agent-registry';
import { AgentsModule } from '../agents/agents.module';
import { SalesAgentDataService } from './sales-agent-data.service';
import { SalesAgentPlanController } from './sales-agent-plan.controller';
import { SALES_AGENT, SalesAgentPlanService } from './sales-agent-plan.service';
import { SalesAgentWorker } from './sales-agent.worker';

@Module({
  imports: [AgentsModule],
  controllers: [SalesAgentPlanController],
  providers: [SalesAgentDataService, SalesAgentPlanService, SalesAgentWorker],
})
export class SalesAgentModule implements OnModuleInit {
  constructor(private readonly registry: AgentRegistry) {}

  onModuleInit() {
    this.registry.register({
      key: SALES_AGENT,
      name: 'Агент продаж',
      description:
        'Каждый день смотрит рекламу на 14 дней вперёд: какие каналы перегружены, какие пустуют и где не записана оплата. Предлагает, что сделать со сделками. Сам ничего не меняет и клиентам не пишет.',
      // The category only labels model spending, and this agent never asks a model.
      category: 'AGENT_LEAD',
      intervalMs: 86_400_000,
      worker: SalesAgentWorker,
      ownerOnly: true,
    });
  }
}

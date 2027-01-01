import { Module, type OnModuleInit } from '@nestjs/common';
import { AgentRegistry } from '../agents/agent-registry';
import { AgentsModule } from '../agents/agents.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { FinanceAgentWorker } from './finance-agent.worker';

@Module({
  imports: [AgentsModule, DashboardModule],
  providers: [FinanceAgentWorker],
})
export class FinanceAgentModule implements OnModuleInit {
  constructor(private readonly registry: AgentRegistry) {}

  onModuleInit() {
    this.registry.register({
      key: 'finance',
      name: 'Агент финансов',
      description:
        'Раз в неделю сравнивает доходы, расходы и окупаемость с прошлыми 28 днями и называет риски. Все суммы считает программа, платить и менять деньги он не может.',
      // The category only labels model spending, and this agent never asks a model.
      category: 'AGENT_LEAD',
      intervalMs: 7 * 86_400_000,
      worker: FinanceAgentWorker,
      ownerOnly: true,
    });
  }
}

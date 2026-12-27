import { Module, type OnModuleInit } from '@nestjs/common';
import { TelegramContentAgentModule } from '../../telegram/telegram-content-agent/telegram-content-agent.module';
import { AgentRegistry } from '../agents/agent-registry';
import { AgentsModule } from '../agents/agents.module';
import { AiModule } from '../ai/ai.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { LeadAgentChatController } from './lead-agent-chat.controller';
import { LeadAgentChatService } from './lead-agent-chat.service';
import { LeadAgentDataService } from './lead-agent-data.service';
import { LeadAgentPlanController } from './lead-agent-plan.controller';
import { LeadAgentPlanService } from './lead-agent-plan.service';
import { LEAD_AGENT } from './lead-agent-snapshot';
import { LeadAgentWorker } from './lead-agent.worker';

@Module({
  imports: [
    AgentsModule,
    AiModule,
    DashboardModule,
    TelegramContentAgentModule,
  ],
  controllers: [LeadAgentChatController, LeadAgentPlanController],
  providers: [
    LeadAgentDataService,
    LeadAgentChatService,
    LeadAgentPlanService,
    LeadAgentWorker,
  ],
})
export class LeadAgentModule implements OnModuleInit {
  constructor(private readonly registry: AgentRegistry) {}

  onModuleInit() {
    this.registry.register({
      key: LEAD_AGENT,
      name: 'Главный агент',
      description:
        'Каждый день проверяет каналы, деньги, рекламу, клиентов, расходы на AI и других агентов. Раз в неделю присылает выводы и план, а о проблеме пишет сразу. Сам ничего не запускает: решаете вы.',
      category: 'AGENT_LEAD',
      intervalMs: 86_400_000,
      worker: LeadAgentWorker,
      ownerOnly: true,
    });
  }
}

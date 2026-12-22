import { Module, type OnModuleInit } from '@nestjs/common';
import { TelegramContentAgentModule } from '../../telegram/telegram-content-agent/telegram-content-agent.module';
import { AgentRegistry } from '../agents/agent-registry';
import { AgentsModule } from '../agents/agents.module';
import { AiModule } from '../ai/ai.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { LeadAgentChatController } from './lead-agent-chat.controller';
import { LeadAgentChatService } from './lead-agent-chat.service';
import { LeadAgentDataService } from './lead-agent-data.service';
import { LEAD_AGENT } from './lead-agent-snapshot';
import { LeadAgentWorker } from './lead-agent.worker';

@Module({
  imports: [
    AgentsModule,
    AiModule,
    DashboardModule,
    TelegramContentAgentModule,
  ],
  controllers: [LeadAgentChatController],
  providers: [LeadAgentDataService, LeadAgentChatService, LeadAgentWorker],
})
export class LeadAgentModule implements OnModuleInit {
  constructor(private readonly registry: AgentRegistry) {}

  onModuleInit() {
    this.registry.register({
      key: LEAD_AGENT,
      name: 'Главный агент',
      description:
        'Каждый день проверяет каналы, деньги, рекламу, клиентов, расходы на AI и других агентов. Раз в неделю присылает выводы, решения и теории для проверки, а о проблеме пишет сразу.',
      category: 'AGENT_LEAD',
      intervalMs: 86_400_000,
      worker: LeadAgentWorker,
      ownerOnly: true,
    });
  }
}

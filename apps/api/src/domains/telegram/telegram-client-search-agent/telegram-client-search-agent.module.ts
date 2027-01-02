import { Module, type OnModuleInit } from '@nestjs/common';
import { AgentRegistry } from '../../operations/agents/agent-registry';
import { AgentsModule } from '../../operations/agents/agents.module';
import { TelegramCrmModule } from '../telegram-crm/telegram-crm.module';
import { ClientSearchWorker } from './client-search.worker';
import { ContactPage } from './contact-page';

export const CLIENT_SEARCH_AGENT = 'client-search';

@Module({
  imports: [AgentsModule, TelegramCrmModule],
  providers: [ContactPage, ClientSearchWorker],
})
export class TelegramClientSearchAgentModule implements OnModuleInit {
  constructor(private readonly registry: AgentRegistry) {}

  onModuleInit() {
    this.registry.register({
      key: CLIENT_SEARCH_AGENT,
      name: 'Поиск клиентов',
      description:
        'Каждый день ищет рекламодателей в интернете и в открытых Telegram-каналах через подписку ChatGPT. Сам выбирает и добавляет места поиска, чаще смотрит там, где клиенты появляются. Каждому ставит «внутренний» или «внешний», записывает продукт и место. Сам клиентам не пишет.',
      category: 'AGENT_CLIENT_SEARCH',
      intervalMs: 86_400_000,
      worker: ClientSearchWorker,
      ownerOnly: true,
    });
  }
}

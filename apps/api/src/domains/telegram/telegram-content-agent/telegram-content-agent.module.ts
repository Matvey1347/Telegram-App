import { Module, type OnModuleInit } from '@nestjs/common';
import { AgentRegistry } from '../../operations/agents/agent-registry';
import { AgentsModule } from '../../operations/agents/agents.module';
import { TelegramChannelsModule } from '../telegram-channels/telegram-channels.module';
import { ContentAgentCommentsService } from './content-agent-comments.service';
import { ContentAgentDataService } from './content-agent-data.service';
import { DAY } from './content-agent-metrics';
import {
  CONTENT_AGENT,
  ContentAgentSettingsService,
} from './content-agent-settings.service';
import { ContentAgentWorker } from './content-agent.worker';

@Module({
  imports: [AgentsModule, TelegramChannelsModule],
  providers: [
    ContentAgentDataService,
    ContentAgentCommentsService,
    ContentAgentSettingsService,
    ContentAgentWorker,
  ],
  exports: [ContentAgentDataService],
})
export class TelegramContentAgentModule implements OnModuleInit {
  constructor(private readonly registry: AgentRegistry) {}

  onModuleInit() {
    this.registry.register({
      key: CONTENT_AGENT,
      name: 'Агент публикаций',
      description:
        'Раз в неделю смотрит результаты постов и комментарии в каналах с автопилотом, пробует новые рубрики и убирает то, что не сработало. Аудиторию, тему и стиль канала не меняет.',
      category: 'AGENT_CONTENT',
      intervalMs: 7 * DAY,
      worker: ContentAgentWorker,
    });
  }
}

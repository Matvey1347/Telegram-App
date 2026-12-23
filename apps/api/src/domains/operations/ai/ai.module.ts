import { Module } from '@nestjs/common';
import { AiDeploymentConfig } from './ai-deployment-config.service';
import { AiModelRegistry } from './ai-model-registry';
import { AiLocalConcurrency } from './ai-local-concurrency';
import { AiProvider } from './ai-provider';
import { AiProviderConnectionController } from './ai-provider-connection.controller';
import { AiProviderConnectionService } from './ai-provider-connection.service';
import { AiProviderCredentials } from './ai-provider-credentials.service';
import { ChatgptLoginService, ChatgptLoginSessions } from './chatgpt-login.service';
import { ChatgptSubscriptionController } from './chatgpt-subscription.controller';
import { ChatgptSubscriptionService } from './chatgpt-subscription.service';
import { AiAdmissionService } from './ai-admission.service';
import { AiSettlementService } from './ai-settlement.service';
import { AiGateway } from './ai-gateway';
import { AiConfigurationService } from './ai-configuration.service';
import { AiUsageReadService } from './ai-usage-read.service';
import { AiUsageRetentionService } from './ai-usage-retention.service';
import { AiUsageController } from './ai-usage.controller';
import { AgentDecisionService } from './agent-decision.service';
import { AgentToolRunner } from './agent-tool-runner';
import { SalesAgentService } from './sales-agent.service';
import { ContentAgentService } from './content-agent.service';
import { ContentAgentController } from './content-agent.controller';
import { McpAgentController } from './mcp-agent.controller';
import { McpController } from './mcp.controller';
import { McpReadersService } from './mcp-readers.service';

@Module({
  controllers: [
    AiProviderConnectionController,
    ChatgptSubscriptionController,
    AiUsageController,
    ContentAgentController,
    McpController,
    McpAgentController,
  ],
  providers: [
    AiDeploymentConfig,
    AiModelRegistry,
    AiLocalConcurrency,
    AiProvider,
    AiProviderCredentials,
    AiProviderConnectionService,
    ChatgptSubscriptionService,
    ChatgptLoginSessions,
    ChatgptLoginService,
    AiAdmissionService,
    AiSettlementService,
    AiGateway,
    AiConfigurationService,
    AiUsageReadService,
    AiUsageRetentionService,
    AgentDecisionService,
    AgentToolRunner,
    SalesAgentService,
    ContentAgentService,
    McpReadersService,
  ],
  exports: [
    AiDeploymentConfig,
    AiGateway,
    AiUsageRetentionService,
    AgentDecisionService,
    AgentToolRunner,
    SalesAgentService,
  ],
})
export class AiModule {}

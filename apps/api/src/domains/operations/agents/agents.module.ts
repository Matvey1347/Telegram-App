import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AgentControlService } from './agent-control.service';
import { AgentRegistry } from './agent-registry';
import { AgentReportDelivery } from './agent-report-delivery.service';
import { AgentRunExecutor } from './agent-run-executor.service';
import { AgentRuntimeService } from './agent-runtime.service';
import { AgentsController } from './agents.controller';

@Module({
  imports: [AiModule],
  controllers: [AgentsController],
  providers: [
    AgentRegistry,
    AgentRunExecutor,
    AgentReportDelivery,
    AgentRuntimeService,
    AgentControlService,
  ],
  exports: [AgentRegistry, AgentRuntimeService, AgentControlService],
})
export class AgentsModule {}

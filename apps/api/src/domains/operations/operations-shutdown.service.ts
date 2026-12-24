import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { releaseAutopilotLeases } from '../telegram/telegram-channels/telegram-ai-posting-autopilot-leases';
import { ScheduledTasksService } from './scheduled-tasks/scheduled-tasks.service';
import { WorkspaceJobRunner } from './workspace-jobs/workspace-job-runner.service';

/** The root module is destroyed before its imports and the global database. */
@Injectable()
export class OperationsShutdownService implements OnModuleDestroy {
  constructor(
    private readonly scheduledTasks: ScheduledTasksService,
    private readonly workspaceJobs: WorkspaceJobRunner,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleDestroy() {
    await Promise.all([
      // First: the drain below may use up the whole window before SIGKILL.
      releaseAutopilotLeases(this.prisma),
      this.scheduledTasks.drainForShutdown(),
      this.workspaceJobs.drainForShutdown(),
    ]);
  }
}

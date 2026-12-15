import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import { WorkspaceJobRetentionService } from './workspace-job-retention.service';
import { WorkspaceJobRunner } from './workspace-job-runner.service';
import { WorkspaceJobsController } from './workspace-jobs.controller';
import { WorkspaceJobsService } from './workspace-jobs.service';

@Module({
  imports: [PrismaModule],
  controllers: [WorkspaceJobsController],
  providers: [
    WorkspaceJobRegistry,
    WorkspaceJobRetentionService,
    WorkspaceJobRunner,
    WorkspaceJobsService,
  ],
  exports: [
    WorkspaceJobRegistry,
    WorkspaceJobRetentionService,
    WorkspaceJobRunner,
    WorkspaceJobsService,
  ],
})
export class WorkspaceJobsModule {}

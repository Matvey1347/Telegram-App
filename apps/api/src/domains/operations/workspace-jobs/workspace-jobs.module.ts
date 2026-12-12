import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import { WorkspaceJobRunner } from './workspace-job-runner.service';
import { WorkspaceJobsController } from './workspace-jobs.controller';
import { WorkspaceJobsService } from './workspace-jobs.service';

@Module({
  imports: [PrismaModule],
  controllers: [WorkspaceJobsController],
  providers: [WorkspaceJobRegistry, WorkspaceJobRunner, WorkspaceJobsService],
  exports: [WorkspaceJobRegistry, WorkspaceJobsService],
})
export class WorkspaceJobsModule {}

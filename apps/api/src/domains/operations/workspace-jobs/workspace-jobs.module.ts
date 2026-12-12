import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import { WorkspaceJobsService } from './workspace-jobs.service';

@Module({
  imports: [PrismaModule],
  providers: [WorkspaceJobRegistry, WorkspaceJobsService],
  exports: [WorkspaceJobRegistry, WorkspaceJobsService],
})
export class WorkspaceJobsModule {}

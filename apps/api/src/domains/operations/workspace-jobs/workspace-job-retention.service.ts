import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import { WORKSPACE_JOB_RETENTION_MS } from './workspace-job.mapper';

const BATCH = 500;
const ACTIVE = ['QUEUED', 'RUNNING'];

/** Runs inside the daily `operational_history.cleanup` task. */
@Injectable()
export class WorkspaceJobRetentionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
  ) {}

  async cleanup(now = new Date()) {
    // A job of a kind no version has understood for the whole retention
    // period would hold its subject forever: it ends, then expires as usual.
    const orphaned = await this.prisma.workspaceJob.updateMany({
      where: {
        status: { in: ACTIVE },
        kind: { notIn: this.registry.kinds() },
        createdAt: { lt: new Date(now.getTime() - WORKSPACE_JOB_RETENTION_MS) },
      },
      data: {
        status: 'FAILED',
        errorCode: 'WORKSPACE_JOB_KIND_UNSUPPORTED',
        finishedAt: now,
        expiresAt: new Date(now.getTime() + WORKSPACE_JOB_RETENTION_MS),
        leaseToken: null,
        leaseUntil: null,
      },
    });
    // A finished job carries its own expiry; a retried one has none.
    const expired = { expiresAt: { lt: now }, status: { notIn: ACTIVE } };
    let deleted = 0;
    for (;;) {
      const batch = await this.prisma.workspaceJob.findMany({
        where: expired,
        select: { id: true },
        take: BATCH,
      });
      const { count } = batch.length
        ? await this.prisma.workspaceJob.deleteMany({
            where: { ...expired, id: { in: batch.map((job) => job.id) } },
          })
        : { count: 0 };
      deleted += count;
      if (batch.length < BATCH || !count) {
        return { deleted, orphaned: orphaned.count };
      }
    }
  }
}

import { Injectable, NotFoundException } from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type { TelegramUnifiedImportDto } from './telegram-unified-import.dto';
import {
  importPayload,
  UNIFIED_IMPORT_KIND,
  type UnifiedImportPayload,
  unifiedImportRows,
} from './telegram-unified-import-job';
import {
  TelegramUnifiedImportService,
  unifiedImportHash,
} from './telegram-unified-import.service';

/** Accepts an import file as a job after the checks of its preview. */
@Injectable()
export class TelegramUnifiedImportAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly imports: TelegramUnifiedImportService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    channelId: string,
    dto: TelegramUnifiedImportDto,
    previewHash: string,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const request = {
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
      actorUserId: userId,
      kind: UNIFIED_IMPORT_KIND,
      idempotencyKey,
      fingerprint: { channelId, manifest: unifiedImportHash(dto) },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const { manifest } = await this.imports.prepare(
      userId,
      channelId,
      dto,
      previewHash,
    );
    const { title } = await this.prisma.telegramChannel.findFirstOrThrow({
      where: { id: channelId, workspaceId: request.workspaceId },
      select: { title: true },
    });
    const times = (manifest.schedule ?? [])
      .filter((row) => row.action !== 'UNSCHEDULE' && !row.imported)
      .map((row) => Date.parse(row.scheduledAt ?? ''))
      .filter(Number.isFinite);
    return this.jobs.admit({
      ...request,
      subject: { type: 'TELEGRAM_CHANNEL', id: channelId, title },
      payload: importPayload(manifest),
      total: unifiedImportRows(manifest).length,
      phase: 'SAVING',
      deadlineAt: times.length ? new Date(Math.min(...times)) : null,
    });
  }

  /** The file of a finished job, with the rows that are done marked in it. */
  async outcome(
    userId: string,
    channelId: string,
    jobId: string,
  ): Promise<UnifiedImportPayload> {
    const job = await this.prisma.workspaceJob.findFirst({
      where: {
        id: jobId,
        workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
        kind: UNIFIED_IMPORT_KIND,
        subjectId: channelId,
        finishedAt: { not: null },
      },
      select: { result: true },
    });
    if (!job?.result)
      throw new NotFoundException({
        code: 'WORKSPACE_JOB_NOT_FOUND',
        message: 'Job not found',
      });
    return job.result as unknown as UnifiedImportPayload;
  }
}

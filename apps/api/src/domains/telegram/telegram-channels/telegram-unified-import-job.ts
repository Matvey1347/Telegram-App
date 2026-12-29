import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import type {
  TelegramUnifiedImportManifest,
  TelegramUnifiedImportOutcome,
  WorkspaceJobPhase,
  WorkspaceJobStepFailure,
} from '@telegram-system/shared';
import { createHash } from 'crypto';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobAccessTarget,
  type WorkspaceJobKeepingContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { authorizeChannelPostsJob } from './telegram-channel-posts-job-access';
import { unifiedImportPermissions } from './telegram-unified-import-permissions';
import { TelegramUnifiedImportService } from './telegram-unified-import.service';

export const UNIFIED_IMPORT_KIND = 'posts.unified_import';
const ROW_FAILED = 'TELEGRAM_POST_IMPORT_ROW_FAILED';

/** A row that is done carries `imported` and the ID of what it made. */
export type UnifiedImportPayload = TelegramUnifiedImportOutcome & {
  /** A crash may have left a finished row without its mark. */
  resumed?: true;
};

export type UnifiedImportPorts = {
  imports: Pick<TelegramUnifiedImportService, 'carryOut'>;
  authorize: (permission: string) => Promise<unknown>;
};

const PHASES = {
  groups: 'SAVING',
  hypotheses: 'SAVING',
  posts: 'CREATING_POSTS',
  schedule: 'SCHEDULING',
  deletions: 'DELETING',
} as const satisfies Record<string, WorkspaceJobPhase>;

export const unifiedImportRows = (manifest: TelegramUnifiedImportManifest) => [
  ...(manifest.groups ?? []),
  ...(manifest.hypotheses ?? []),
  ...(manifest.posts ?? []),
  ...(manifest.schedule ?? []),
  ...(manifest.delete?.posts ?? []),
  ...(manifest.delete?.hypotheses ?? []),
  ...(manifest.delete?.groups ?? []),
];

/** JSON drops the `undefined` fields that a stored payload cannot hold. */
export const importPayload = (manifest: TelegramUnifiedImportManifest) =>
  JSON.parse(JSON.stringify({ manifest })) as Prisma.InputJsonObject;

/**
 * Carries out an import file row by row. The payload is the file itself with
 * the finished rows marked, so a run after a restart and a retry take only
 * the others. The row a crash caught may run twice: what it creates has an ID
 * worked out from the job, so the repeat finds it.
 */
@Injectable()
export class TelegramUnifiedImportJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: UNIFIED_IMPORT_KIND,
      authorize: (userId, job, action) =>
        this.may(userId, job, action === 'manage'),
      // The file with its marks outlives the payload: a person corrects the
      // rows that failed and imports the rest of the same file.
      result: ({ payload }) =>
        Promise.resolve(
          importPayload((payload as UnifiedImportPayload).manifest),
        ),
      run: async (context) => {
        const { workspaceId, actorUserId } = context.job;
        // Request-scoped: injecting them would keep this job unregistered.
        const [imports, access] = await Promise.all([
          resolveForWorkspace(
            this.moduleRef,
            TelegramUnifiedImportService,
            workspaceId,
          ),
          resolveForWorkspace(
            this.moduleRef,
            WorkspaceAuthorizationService,
            workspaceId,
          ),
        ]);
        return this.run(context, {
          imports,
          authorize: (permission) => access.require(actorUserId, permission),
        });
      },
    });
  }

  /**
   * Whoever repeats or stops an import needs the rights of its rows: the run
   * itself asks only for the rights of the author.
   */
  private async may(
    userId: string,
    job: WorkspaceJobAccessTarget,
    manage: boolean,
  ) {
    let permissions = ['posts.view'];
    if (manage) {
      const stored = await this.prisma.workspaceJob.findFirst({
        where: { id: job.id, workspaceId: job.workspaceId },
        select: { payload: true },
      });
      const payload = stored?.payload as UnifiedImportPayload | null;
      permissions = unifiedImportPermissions(
        payload?.manifest ?? { version: 1 },
      );
    }
    for (const permission of permissions)
      if (
        !(await authorizeChannelPostsJob(
          this.moduleRef,
          userId,
          job,
          permission,
        ))
      )
        return false;
    return true;
  }

  async run(
    { job, checkpoint, progress, keep }: WorkspaceJobKeepingContext,
    { imports, authorize }: UnifiedImportPorts,
  ): Promise<WorkspaceJobRunResult> {
    const { manifest, ...payload } = job.payload as UnifiedImportPayload;
    // A repeat by a person starts the count of attempts anew, so the job
    // remembers that a run before this one was cut off.
    const resumed = payload.resumed || job.attemptCount > 1;
    const save = () =>
      keep({ ...importPayload(manifest), ...(resumed ? { resumed } : {}) });
    if (resumed) save();
    const rows = unifiedImportRows(manifest);
    const done = () => rows.filter((row) => row.imported).length;
    const failures: WorkspaceJobStepFailure[] = [];
    try {
      for (const permission of unifiedImportPermissions(manifest))
        await authorize(permission);
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      const { code } = structuredErrorPayload(error, ROW_FAILED, '');
      return { status: 'FAILED', errorCode: code };
    }

    await imports.carryOut(job.actorUserId, job.subjectId ?? '', manifest, {
      resumed,
      identity: (key) =>
        `c${createHash('sha256').update(`${job.id}:${key}`).digest('hex').slice(0, 24)}`,
      beforeRow: checkpoint,
      afterRow: async ({ key, section, label, error }) => {
        if (error) {
          const { code, message, params } = structuredErrorPayload(
            error,
            ROW_FAILED,
            error instanceof Error ? error.message : 'Could not import the row',
          );
          failures.push({
            stepKey: key,
            title: label,
            channel: null,
            error: { code, message, ...(params ? { params } : {}) },
            retryable: true,
          });
        }
        save();
        await progress({ phase: PHASES[section], completed: done() });
      },
    });

    if (!failures.length) return { status: 'SUCCEEDED' };
    if (done()) return { status: 'PARTIAL', failures };
    return { status: 'FAILED', failures, errorCode: failures[0].error.code };
  }
}

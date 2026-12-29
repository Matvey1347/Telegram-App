import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import type {
  StructuredApiError,
  TelegramFileImportOutcome,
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
import type {
  ImportPostGroupDto,
  ImportTelegramManagedPostRowDto,
} from './dto';
import { authorizeChannelPostsJob } from './telegram-channel-posts-job-access';
import type { ManagedPostImportResultRow } from './telegram-channels.internal';
import { TelegramManagedPostImportService } from './telegram-managed-post-import.service';
import { TelegramPostGroupsService } from './telegram-post-groups.service';

const ROW_FAILED = 'TELEGRAM_POST_IMPORT_ROW_FAILED';

export const FILE_IMPORTS = {
  'posts.import_posts': 'CREATING_POSTS',
  'posts.import_groups': 'SAVING',
} as const satisfies Record<string, WorkspaceJobPhase>;
export type FileImportKind = keyof typeof FILE_IMPORTS;

type FileImportRow<Value> = { title: string; value: Value; done?: true };
export type FileImportPayload = {
  /** The group for the posts whose row names none. */
  postGroupId?: string | null;
  posts?: FileImportRow<ImportTelegramManagedPostRowDto>[];
  groups?: FileImportRow<ImportPostGroupDto>[];
};

export type FileImportPorts = {
  authorize: (permission: string) => Promise<unknown>;
  importPost: (
    row: ImportTelegramManagedPostRowDto,
    postGroupId: string | null,
  ) => Promise<ManagedPostImportResultRow>;
  createGroup: (row: ImportPostGroupDto, id: string) => Promise<unknown>;
};

/** A group that takes posts moves them, which is an edit of each. */
export const fileImportPermissions = ({ groups = [] }: FileImportPayload) => [
  'posts.create',
  ...(groups.some(({ value }) => value.postIds?.length)
    ? ['posts.editAny']
    : []),
];

/** JSON drops the `undefined` fields that a stored payload cannot hold. */
export const fileImportJson = (payload: FileImportPayload) =>
  JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonObject;

const fileRows = ({ posts, groups }: FileImportPayload) => [
  ...(posts ?? []),
  ...(groups ?? []),
];

/**
 * Imports a file of posts or of groups row by row. The payload is the file
 * with the finished rows marked, so a run after a restart and a retry take
 * only the others. The row a crash caught may run twice: a post is found by
 * its content and a group by an ID worked out from the job.
 */
@Injectable()
export class TelegramFileImportJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    for (const kind of Object.keys(FILE_IMPORTS) as FileImportKind[])
      this.registry.register({
        kind,
        authorize: (userId, job, action) =>
          this.may(userId, job, action === 'manage'),
        // `failures` is cut at fifty, and a person keeps what was not imported.
        result: ({ payload }) => {
          const outcome: TelegramFileImportOutcome = {
            done: fileRows(payload as FileImportPayload).flatMap(
              (row, index) => (row.done ? [index] : []),
            ),
          };
          return Promise.resolve(outcome);
        },
        run: async (context) =>
          this.run(kind, context, await this.ports(context)),
      });
  }

  private async ports({
    job: { workspaceId, actorUserId, subjectId },
  }: WorkspaceJobKeepingContext): Promise<FileImportPorts> {
    const channelId = subjectId ?? '';
    // Request-scoped: injecting them would keep this job unregistered.
    const [imports, groups, access] = await Promise.all([
      resolveForWorkspace(
        this.moduleRef,
        TelegramManagedPostImportService,
        workspaceId,
      ),
      resolveForWorkspace(
        this.moduleRef,
        TelegramPostGroupsService,
        workspaceId,
      ),
      resolveForWorkspace(
        this.moduleRef,
        WorkspaceAuthorizationService,
        workspaceId,
      ),
    ]);
    return {
      authorize: (permission) => access.require(actorUserId, permission),
      importPost: async (row, postGroupId) =>
        (
          await imports.importManagedPosts(actorUserId, channelId, {
            postGroupId,
            rows: [row],
          })
        ).rows[0],
      createGroup: (row, id) =>
        groups.createPostGroup(
          actorUserId,
          { ...row, telegramChannelId: channelId },
          id,
        ),
    };
  }

  /** Whoever repeats or stops an import needs the rights of its rows. */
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
      permissions = fileImportPermissions(
        (stored?.payload ?? {}) as FileImportPayload,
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
    kind: FileImportKind,
    { job, checkpoint, progress, keep }: WorkspaceJobKeepingContext,
    { authorize, importPost, createGroup }: FileImportPorts,
  ): Promise<WorkspaceJobRunResult> {
    const payload = job.payload as FileImportPayload;
    try {
      for (const permission of fileImportPermissions(payload))
        await authorize(permission);
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      const { code } = structuredErrorPayload(error, ROW_FAILED, '');
      return { status: 'FAILED', errorCode: code };
    }

    const rows = fileRows(payload);
    const failures: WorkspaceJobStepFailure[] = [];
    const report = () =>
      progress({
        phase: FILE_IMPORTS[kind],
        completed: rows.filter(({ done }) => done).length,
      });
    /** `null` when the row is done. */
    const carryOut = async (index: number) => {
      const post = payload.posts?.[index];
      if (!post) {
        const id = createHash('sha256').update(`${job.id}:${index}`);
        await createGroup(
          payload.groups![index].value,
          `c${id.digest('hex').slice(0, 24)}`,
        );
        return null;
      }
      const result = await importPost(post.value, payload.postGroupId ?? null);
      if (result.status !== 'skipped' && result.status !== 'scheduleFailed')
        return null;
      const code = result.errorCode ?? ROW_FAILED;
      return {
        code,
        message: result.error ?? 'Could not import the row',
        ...(code === 'TELEGRAM_POST_IMPORT_ROW_INVALID'
          ? { params: { row: index + 1 } }
          : result.errorParams && { params: result.errorParams }),
      } satisfies StructuredApiError;
    };

    await report();
    for (const [index, row] of rows.entries()) {
      if (row.done) continue;
      await checkpoint();
      let error: StructuredApiError | null;
      try {
        error = await carryOut(index);
      } catch (thrown) {
        const { code, message, params } = structuredErrorPayload(
          thrown,
          ROW_FAILED,
          'Could not import the row',
        );
        error = { code, message, ...(params ? { params } : {}) };
      }
      if (error)
        failures.push({
          stepKey: String(index),
          title: row.title,
          channel: null,
          error,
          retryable: true,
        });
      else {
        row.done = true;
        keep(fileImportJson(payload));
      }
      await report();
    }

    if (!failures.length) return { status: 'SUCCEEDED' };
    if (rows.some(({ done }) => done)) return { status: 'PARTIAL', failures };
    return { status: 'FAILED', failures, errorCode: failures[0].error.code };
  }
}

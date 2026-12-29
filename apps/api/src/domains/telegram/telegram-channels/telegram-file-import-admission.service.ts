import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  TelegramFileImportOutcome,
  WorkspaceJobAdmission,
} from '@telegram-system/shared';
import { createHash } from 'crypto';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type { ImportPostGroupsJobDto, ImportPostsJobDto } from './dto';
import {
  FILE_IMPORTS,
  type FileImportKind,
  type FileImportPayload,
  fileImportJson,
} from './telegram-file-import-job';
import {
  postGroupNotFound,
  telegramPostsNotFound,
} from './telegram-posts.errors';

const titleOf = (title: unknown, index: number) =>
  (typeof title === 'string' && title.trim()) || `#${index + 1}`;

/** Accepts a file of posts or of groups for a channel as a job. */
@Injectable()
export class TelegramFileImportAdmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  posts(
    userId: string,
    channelId: string,
    dto: ImportPostsJobDto,
    idempotencyKey: string | undefined,
  ) {
    const times = dto.rows
      .map(({ scheduledAt }) =>
        typeof scheduledAt === 'string' ? Date.parse(scheduledAt) : NaN,
      )
      .filter((time) => time > Date.now());
    return this.accept(
      'posts.import_posts',
      userId,
      channelId,
      idempotencyKey,
      {
        postGroupId: dto.postGroupId?.trim() || null,
        posts: dto.rows.map((value, index) => ({
          title: titleOf(value.title, index),
          value,
        })),
      },
      times.length ? new Date(Math.min(...times)) : null,
    );
  }

  groups(
    userId: string,
    channelId: string,
    dto: ImportPostGroupsJobDto,
    idempotencyKey: string | undefined,
  ) {
    return this.accept(
      'posts.import_groups',
      userId,
      channelId,
      idempotencyKey,
      {
        groups: dto.groups.map((value, index) => ({
          title: titleOf(value.title, index),
          value,
        })),
      },
      null,
    );
  }

  /** Which rows of the file a finished job has carried out. */
  async outcome(
    userId: string,
    channelId: string,
    jobId: string,
  ): Promise<TelegramFileImportOutcome> {
    const job = await this.prisma.workspaceJob.findFirst({
      where: {
        id: jobId,
        workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
        kind: { in: Object.keys(FILE_IMPORTS) },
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
    return job.result as unknown as TelegramFileImportOutcome;
  }

  private async accept(
    kind: FileImportKind,
    userId: string,
    channelId: string,
    idempotencyKey: string | undefined,
    file: FileImportPayload,
    deadlineAt: Date | null,
  ): Promise<WorkspaceJobAdmission> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const payload = fileImportJson(file);
    const request = {
      workspaceId,
      actorUserId: userId,
      kind,
      idempotencyKey,
      fingerprint: {
        channelId,
        file: createHash('sha256')
          .update(JSON.stringify(payload))
          .digest('hex'),
      },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId },
      select: { id: true, title: true },
    });
    if (!channel)
      throw telegramPostsNotFound(
        'TELEGRAM_CHANNEL_NOT_FOUND',
        'Telegram channel not found',
      );
    if (
      file.postGroupId &&
      !(await this.prisma.postGroup.count({
        where: {
          id: file.postGroupId,
          workspaceId,
          telegramChannelId: channelId,
        },
      }))
    )
      throw postGroupNotFound();
    return this.jobs.admit({
      ...request,
      subject: { type: 'TELEGRAM_CHANNEL', ...channel },
      payload,
      total: (file.posts ?? file.groups ?? []).length,
      phase: FILE_IMPORTS[kind],
      deadlineAt,
    });
  }
}

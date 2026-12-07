import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  isDurableTelegramDraftImport,
  type TelegramDraftImportAdmission,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  assertDraftImportAccess,
  DRAFT_IMPORT_ACTIVE,
  DRAFT_IMPORT_HISTORY_LIMIT,
  DraftImportAccessRevoked,
  draftImportClock,
  draftImportStatus,
  draftImportStatusSelect,
  lockDraftImportScope,
  pruneDraftImportHistory,
} from './telegram-draft-import-store';
import { TelegramDraftImportWorker } from './telegram-draft-import-worker.service';
import { normalizeUnifiedImportManifest } from './telegram-unified-import-normalize';
import {
  TelegramUnifiedImportService,
  unifiedImportHash,
} from './telegram-unified-import.service';

import { validateTelegramImportCommand } from './telegram-import-operation-time';
import { ordinaryDraftImportWhere } from './telegram-draft-import-update-scope';
import { draftImportStages } from './telegram-draft-import-stage';

@Injectable()
export class TelegramDraftImportOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly unifiedImport: TelegramUnifiedImportService,
    private readonly worker: TelegramDraftImportWorker,
  ) {}

  async admit(
    userId: string,
    channelId: string,
    input: TelegramDraftImportAdmission,
  ) {
    const scope = await this.scope(userId, channelId);
    const { clientCommandId, manifest } = input;
    const actualHash = unifiedImportHash(manifest);
    const key = {
      workspaceId_channelId_actorUserId_clientCommandId: {
        ...scope,
        clientCommandId,
      },
    };
    const replay = (prior: Parameters<typeof draftImportStatus>[0]) => {
      if (prior.manifestHash !== actualHash)
        throw new ConflictException(
          'Draft import command already identifies a different manifest',
        );
      if (input.manifestHash !== actualHash)
        throw new BadRequestException('Manifest changed after preview');
      return draftImportStatus(prior);
    };
    const existing = await this.prisma.telegramDraftImportOperation.findUnique({
      where: key,
      select: draftImportStatusSelect,
    });
    if (existing) {
      const result = replay(existing);
      if (result.status === 'PENDING' || result.status === 'RUNNING')
        this.worker.wake();
      return result;
    }

    if (!isDurableTelegramDraftImport(manifest))
      throw new BadRequestException(
        'This operation only accepts ordinary draft creation and updates without related changes',
      );
    const preview = await this.unifiedImport.preview(
      userId,
      channelId,
      manifest,
    );
    if (
      preview.manifestHash !== input.manifestHash ||
      actualHash !== input.manifestHash
    )
      throw new BadRequestException('Manifest changed after preview');
    if (!preview.valid)
      throw new BadRequestException('Unified import has validation errors');
    if (!isDurableTelegramDraftImport(manifest, preview))
      throw new BadRequestException(
        'An update target is no longer an ordinary draft',
      );
    const normalized = normalizeUnifiedImportManifest(manifest);
    const result = await this.prisma
      .$transaction(async (tx) => {
        await lockDraftImportScope(tx, scope);
        const prior = await tx.telegramDraftImportOperation.findUnique({
          where: key,
          select: draftImportStatusSelect,
        });
        if (prior) return replay(prior);
        try {
          await assertDraftImportAccess(tx, scope);
        } catch (error) {
          if (!(error instanceof DraftImportAccessRevoked)) throw error;
          throw new NotFoundException('Telegram channel not found');
        }
        const now = await draftImportClock(tx);
        validateTelegramImportCommand(
          clientCommandId,
          now,
          'TELEGRAM_DRAFT_IMPORT',
        );
        const active = await tx.telegramDraftImportOperation.count({
          where: { ...scope, status: { in: [...DRAFT_IMPORT_ACTIVE] } },
        });
        if (active >= DRAFT_IMPORT_HISTORY_LIMIT)
          throw new ConflictException(
            'Too many active draft imports for this channel',
          );
        const revisions = new Map(
          preview.sections
            ?.find((section) => section.key === 'posts')
            ?.items.filter((item) => item.draftUpdateRevision)
            .map((item) => [item.ref, item.draftUpdateRevision!]) ?? [],
        );
        const updateTargets = [
          ...(normalized.posts ?? []).flatMap((post) =>
            post.action !== 'CREATE' && post.id
              ? [{ id: post.id, ref: post.ref }]
              : [],
          ),
          ...(normalized.delete?.posts ?? []).map((row) => ({
            id: row.id,
            ref: `delete:post:${row.id}`,
          })),
        ];
        const updateIds = updateTargets.map((post) => post.id);
        if (updateIds.length) {
          const current = await tx.telegramManagedPost.findMany({
            where: {
              ...ordinaryDraftImportWhere,
              workspaceId: scope.workspaceId,
              telegramChannelId: scope.channelId,
              id: { in: updateIds },
            },
            select: { id: true, updatedAt: true },
          });
          const byId = new Map(
            current.map((post) => [post.id, post.updatedAt.toISOString()]),
          );
          if (
            updateTargets.some(
              (post) => byId.get(post.id) !== revisions.get(post.ref),
            )
          )
            throw new ConflictException(
              'An import draft changed before admission',
            );
        }
        const linkUpdateIds = (normalized.posts ?? []).flatMap((post) =>
          post.action === 'UPDATE' &&
          post.id &&
          Array.isArray(post.hypothesisRefs)
            ? [post.id]
            : [],
        );
        const hypothesisIdsByPost = new Map<string, string[]>();
        if (linkUpdateIds.length) {
          const links = await tx.telegramManagedPostContentHypothesis.findMany({
            where: { managedPostId: { in: linkUpdateIds } },
            select: { managedPostId: true, hypothesisId: true },
            orderBy: { hypothesisId: 'asc' },
          });
          for (const link of links) {
            const ids = hypothesisIdsByPost.get(link.managedPostId) ?? [];
            ids.push(link.hypothesisId);
            hypothesisIdsByPost.set(link.managedPostId, ids);
          }
        }
        const groupRevisions = new Map(
          preview.sections
            ?.find((section) => section.key === 'groups')
            ?.items.filter((item) => item.groupUpdateRevision)
            .map((item) => [item.ref, item.groupUpdateRevision!]) ?? [],
        );
        const groupUpdateIds = (normalized.groups ?? []).flatMap((group) =>
          group.action === 'UPDATE' && group.id ? [group.id] : [],
        );
        if (groupUpdateIds.length) {
          const current = await tx.postGroup.findMany({
            where: {
              workspaceId: scope.workspaceId,
              telegramChannelId: scope.channelId,
              isSystem: false,
              systemKey: null,
              id: { in: groupUpdateIds },
            },
            select: { id: true, updatedAt: true },
          });
          const byId = new Map(
            current.map((group) => [group.id, group.updatedAt.toISOString()]),
          );
          if (
            normalized.groups?.some(
              (group) =>
                group.action === 'UPDATE' &&
                byId.get(group.id!) !== groupRevisions.get(group.ref),
            )
          )
            throw new ConflictException(
              'An import group changed before admission',
            );
        }
        const hypothesisRevisions = new Map(
          preview.sections
            ?.find((section) => section.key === 'hypotheses')
            ?.items.filter((item) => item.hypothesisUpdateRevision)
            .map((item) => [item.ref, item.hypothesisUpdateRevision!]) ?? [],
        );
        const hypothesisUpdateIds = (normalized.hypotheses ?? []).flatMap(
          (row) => (row.action !== 'CREATE' && row.id ? [row.id] : []),
        );
        const postIdsByHypothesis = new Map<string, string[]>();
        const assignmentUpdateIds = (normalized.hypotheses ?? []).flatMap(
          (row) =>
            row.action !== 'CREATE' &&
            row.id &&
            Array.isArray(row.value?.postIds)
              ? [row.id]
              : [],
        );
        if (hypothesisUpdateIds.length) {
          const current = await tx.telegramContentHypothesis.findMany({
            where: {
              workspaceId: scope.workspaceId,
              telegramChannelId: scope.channelId,
              id: { in: hypothesisUpdateIds },
            },
            select: { id: true, updatedAt: true },
          });
          const byId = new Map(
            current.map((row) => [row.id, row.updatedAt.toISOString()]),
          );
          if (
            normalized.hypotheses?.some(
              (row) =>
                row.action !== 'CREATE' &&
                byId.get(row.id!) !== hypothesisRevisions.get(row.ref),
            )
          )
            throw new ConflictException(
              'An import hypothesis changed before admission',
            );
        }
        if (assignmentUpdateIds.length) {
          const links = await tx.telegramManagedPostContentHypothesis.findMany({
            where: { hypothesisId: { in: assignmentUpdateIds } },
            select: { hypothesisId: true, managedPostId: true },
            orderBy: { managedPostId: 'asc' },
          });
          for (const link of links) {
            const ids = postIdsByHypothesis.get(link.hypothesisId) ?? [];
            ids.push(link.managedPostId);
            postIdsByHypothesis.set(link.hypothesisId, ids);
          }
        }
        const stages = draftImportStages(
          normalized,
          revisions,
          hypothesisIdsByPost,
          groupRevisions,
          hypothesisRevisions,
          postIdsByHypothesis,
        );
        const storedManifest =
          normalized.groups?.length ||
          normalized.hypotheses?.length ||
          normalized.delete?.posts?.length ||
          normalized.posts?.some(
            (post) =>
              post.action === 'DELETE' ||
              (post.action === 'UPDATE' && Array.isArray(post.hypothesisRefs)),
          )
            ? { version: normalized.version, stages }
            : {
                ...normalized,
                posts: (normalized.posts ?? []).map((post) => ({
                  ...post,
                  ...(post.action === 'UPDATE' && {
                    expectedRevision: revisions.get(post.ref),
                  }),
                })),
              };
        const row = await tx.telegramDraftImportOperation.create({
          data: {
            ...scope,
            clientCommandId,
            manifestHash: actualHash,
            manifest: JSON.parse(
              JSON.stringify(storedManifest),
            ) as Prisma.InputJsonValue,
            total: stages.length,
            dueAt: now,
            createdAt: now,
            updatedAt: now,
          },
          select: draftImportStatusSelect,
        });
        return draftImportStatus(row);
      })
      .catch((error: unknown) => {
        // The write may have committed even if the database response was lost.
        if (!(error instanceof HttpException)) this.worker.wake();
        throw error;
      });
    this.worker.wake();
    return result;
  }

  async list(userId: string, channelId: string) {
    const scope = await this.scope(userId, channelId);
    const active = await this.prisma.telegramDraftImportOperation.findMany({
      where: { ...scope, status: { in: [...DRAFT_IMPORT_ACTIVE] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: DRAFT_IMPORT_HISTORY_LIMIT,
      select: draftImportStatusSelect,
    });
    const remaining = DRAFT_IMPORT_HISTORY_LIMIT - active.length;
    const history = remaining
      ? await this.prisma.telegramDraftImportOperation.findMany({
          where: {
            ...scope,
            status: { notIn: [...DRAFT_IMPORT_ACTIVE] },
            id: { notIn: active.map((row) => row.id) },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: remaining,
          select: draftImportStatusSelect,
        })
      : [];
    return [...active, ...history].map(draftImportStatus);
  }

  async detail(userId: string, channelId: string, operationId: string) {
    const scope = await this.scope(userId, channelId);
    return draftImportStatus(
      await this.findOperation(this.prisma, scope, operationId),
    );
  }

  async cancel(userId: string, channelId: string, operationId: string) {
    const scope = await this.scope(userId, channelId);
    const result = await this.prisma.$transaction(async (tx) => {
      await lockDraftImportScope(tx, scope);
      const now = await draftImportClock(tx);
      const cancelled = await tx.telegramDraftImportOperation.updateMany({
        where: {
          ...scope,
          id: operationId,
          status: { in: [...DRAFT_IMPORT_ACTIVE] },
        },
        data: {
          status: 'CANCELLED',
          claimToken: null,
          dueAt: null,
          manifest: Prisma.JsonNull,
          updatedAt: now,
        },
      });
      const result = draftImportStatus(
        await this.findOperation(tx, scope, operationId),
      );
      if (cancelled.count) await pruneDraftImportHistory(tx, scope, now);
      return result;
    });
    this.worker.wake();
    return result;
  }

  private async scope(userId: string, channelId: string) {
    return {
      workspaceId: await this.unifiedImport.resolveActiveChannelWorkspaceId(
        userId,
        channelId,
      ),
      actorUserId: userId,
      channelId,
    };
  }

  private async findOperation(
    db: Prisma.TransactionClient,
    scope: { workspaceId: string; actorUserId: string; channelId: string },
    operationId: string,
  ) {
    const row = await db.telegramDraftImportOperation.findFirst({
      where: { ...scope, id: operationId },
      select: draftImportStatusSelect,
    });
    if (!row) throw new NotFoundException('Draft import operation not found');
    return row;
  }
}

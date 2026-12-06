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
  DRAFT_IMPORT_COMMAND_WINDOW_MS,
  DRAFT_IMPORT_FUTURE_SKEW_MS,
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

function validateNewDraftImportCommand(clientCommandId: string, now: Date) {
  const timestamp = /^(\d{13}):[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.exec(
    clientCommandId,
  )?.[1];
  if (!timestamp)
    throw new BadRequestException({
      code: 'TELEGRAM_DRAFT_IMPORT_COMMAND_INVALID',
      message: 'Draft import command must contain a timestamp and UUID.',
    });
  const age = now.getTime() - Number(timestamp);
  if (
    age > DRAFT_IMPORT_COMMAND_WINDOW_MS ||
    age < -DRAFT_IMPORT_FUTURE_SKEW_MS
  )
    throw new BadRequestException({
      code: 'TELEGRAM_DRAFT_IMPORT_COMMAND_EXPIRED',
      message:
        'Draft import command timestamp is outside the admission window.',
    });
}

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
        'This operation only accepts new drafts without related changes',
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
        validateNewDraftImportCommand(clientCommandId, now);
        const active = await tx.telegramDraftImportOperation.count({
          where: { ...scope, status: { in: [...DRAFT_IMPORT_ACTIVE] } },
        });
        if (active >= DRAFT_IMPORT_HISTORY_LIMIT)
          throw new ConflictException(
            'Too many active draft imports for this channel',
          );
        const row = await tx.telegramDraftImportOperation.create({
          data: {
            ...scope,
            clientCommandId,
            manifestHash: actualHash,
            manifest: JSON.parse(
              JSON.stringify(normalized),
            ) as Prisma.InputJsonValue,
            total: normalized.posts!.length,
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

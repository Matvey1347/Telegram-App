import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { ServiceUnavailableException } from '@nestjs/common';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { TelegramPublicChannelImportAdmission } from '@telegram-system/shared';
import { parseTelegramImportInput } from '@api/telegram/shared/imports/telegram-import.helpers';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  IMPORT_OPERATION_HISTORY_LIMIT,
  readTelegramImportClock,
  validateTelegramImportCommand,
} from './telegram-import-operation-time';
import {
  assertPublicChannelImportMembership,
  lockPublicChannelImportScope,
  PUBLIC_CHANNEL_IMPORT_ACTIVE,
  PublicChannelImportAccessRevoked,
  type PublicChannelImportScope,
  publicChannelImportStatus,
  publicChannelImportStatusSelect,
  prunePublicChannelImportHistory,
} from './telegram-public-channel-import-store';
import { TelegramPublicChannelImportWorker } from './telegram-public-channel-import-worker.service';

export const MAX_PUBLIC_CHANNEL_IMPORT_INPUTS = 20;

const publicChannelInputError =
  'Enter a public Telegram username, channel link, or title';

function publicChannelInputs(values: string[]) {
  if (
    !Array.isArray(values) ||
    !values.length ||
    values.length > MAX_PUBLIC_CHANNEL_IMPORT_INPUTS
  )
    throw new BadRequestException(
      'Enter between one and twenty public Telegram channels',
    );
  const parsed = values.map((value) => {
    if (typeof value !== 'string' || value.length > 300)
      throw new BadRequestException(publicChannelInputError);
    let input: ReturnType<typeof parseTelegramImportInput>;
    try {
      input = parseTelegramImportInput(value);
    } catch {
      throw new BadRequestException(publicChannelInputError);
    }
    if (input.type === 'username') return input.channelRef;
    if (
      input.type === 'title' &&
      !/^(?:@|\+(?!\s)|[\w+.-]+:\/|tg:)/i.test(input.titleQuery) &&
      !/(?:t\.me|telegram\.me)\//i.test(input.titleQuery)
    )
      return input.titleQuery;
    throw new BadRequestException(publicChannelInputError);
  });
  return [...new Set(parsed)];
}

@Injectable()
export class TelegramPublicChannelImportOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly worker: TelegramPublicChannelImportWorker,
  ) {}

  async admit(userId: string, input: TelegramPublicChannelImportAdmission) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local Telegram bot runtime cannot admit remote background operations.',
      );
    const scope = await this.scope(userId);
    const inputs = publicChannelInputs(input.inputs);
    const { clientCommandId } = input;
    const inputHash = createHash('sha256')
      .update(JSON.stringify(inputs))
      .digest('hex');
    const where = {
      workspaceId_actorUserId_clientCommandId: { ...scope, clientCommandId },
    };
    const replay = (prior: Parameters<typeof publicChannelImportStatus>[0]) => {
      if (prior.inputHash !== inputHash)
        throw new ConflictException(
          'Import command already identifies different channels',
        );
      return publicChannelImportStatus(prior);
    };
    const existing =
      await this.prisma.telegramPublicChannelImportOperation.findUnique({
        where,
        select: publicChannelImportStatusSelect,
      });
    if (existing) {
      const result = replay(existing);
      if (result.status === 'PENDING' || result.status === 'RUNNING')
        this.worker.wake();
      return result;
    }
    const result = await this.prisma
      .$transaction(async (tx) => {
        await lockPublicChannelImportScope(tx, scope);
        const prior = await tx.telegramPublicChannelImportOperation.findUnique({
          where,
          select: publicChannelImportStatusSelect,
        });
        if (prior) return replay(prior);
        try {
          await assertPublicChannelImportMembership(tx, scope);
        } catch (error) {
          if (!(error instanceof PublicChannelImportAccessRevoked)) throw error;
          throw new ForbiddenException('Workspace membership changed');
        }
        const now = await readTelegramImportClock(tx);
        validateTelegramImportCommand(
          clientCommandId,
          now,
          'TELEGRAM_PUBLIC_CHANNEL_IMPORT',
        );
        const active = await tx.telegramPublicChannelImportOperation.count({
          where: {
            ...scope,
            status: { in: [...PUBLIC_CHANNEL_IMPORT_ACTIVE] },
          },
        });
        if (active >= IMPORT_OPERATION_HISTORY_LIMIT)
          throw new ConflictException('Too many active channel imports');
        return publicChannelImportStatus(
          await tx.telegramPublicChannelImportOperation.create({
            data: {
              ...scope,
              clientCommandId,
              inputHash,
              inputs,
              total: inputs.length,
              dueAt: now,
              createdAt: now,
              updatedAt: now,
            },
            select: publicChannelImportStatusSelect,
          }),
        );
      })
      .catch((error: unknown) => {
        if (!(error instanceof HttpException)) this.worker.wake();
        throw error;
      });
    if (result.status === 'PENDING' || result.status === 'RUNNING')
      this.worker.wake();
    return result;
  }

  async list(userId: string) {
    const scope = await this.scope(userId);
    const active =
      await this.prisma.telegramPublicChannelImportOperation.findMany({
        where: { ...scope, status: { in: [...PUBLIC_CHANNEL_IMPORT_ACTIVE] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: IMPORT_OPERATION_HISTORY_LIMIT,
        select: publicChannelImportStatusSelect,
      });
    const remaining = IMPORT_OPERATION_HISTORY_LIMIT - active.length;
    const history = remaining
      ? await this.prisma.telegramPublicChannelImportOperation.findMany({
          where: {
            ...scope,
            status: { notIn: [...PUBLIC_CHANNEL_IMPORT_ACTIVE] },
            id: { notIn: active.map((row) => row.id) },
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: remaining,
          select: publicChannelImportStatusSelect,
        })
      : [];
    return [...active, ...history].map(publicChannelImportStatus);
  }

  async detail(userId: string, operationId: string) {
    const scope = await this.scope(userId);
    return publicChannelImportStatus(
      await this.findOperation(this.prisma, scope, operationId),
    );
  }

  async cancel(userId: string, operationId: string) {
    const scope = await this.scope(userId);
    const result = await this.prisma.$transaction(async (tx) => {
      await lockPublicChannelImportScope(tx, scope);
      const now = await readTelegramImportClock(tx);
      const { count } =
        await tx.telegramPublicChannelImportOperation.updateMany({
          where: {
            ...scope,
            id: operationId,
            status: { in: [...PUBLIC_CHANNEL_IMPORT_ACTIVE] },
          },
          data: {
            status: 'CANCELLED',
            claimToken: null,
            dueAt: null,
            inputs: [],
            updatedAt: now,
          },
        });
      const row = await this.findOperation(tx, scope, operationId);
      if (count) await prunePublicChannelImportHistory(tx, scope, now);
      return publicChannelImportStatus(row);
    });
    this.worker.wake();
    return result;
  }

  private async scope(userId: string) {
    return {
      actorUserId: userId,
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
    };
  }

  private async findOperation(
    db: Prisma.TransactionClient,
    scope: PublicChannelImportScope,
    operationId: string,
  ) {
    const row = await db.telegramPublicChannelImportOperation.findFirst({
      where: { ...scope, id: operationId },
      select: publicChannelImportStatusSelect,
    });
    if (!row) throw new NotFoundException('Channel import operation not found');
    return row;
  }
}

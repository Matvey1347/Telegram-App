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
import { Prisma } from '@prisma/client';
import type { TelegramPrivateChannelImportAdmission } from '@telegram-system/shared';
import { parseExactTelegramPrivateInvite } from '@telegram-system/shared/telegram-private-invite';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  IMPORT_OPERATION_HISTORY_LIMIT,
  readTelegramImportClock,
  validateTelegramImportCommand,
} from './telegram-import-operation-time';
import {
  assertPrivateChannelImportMembership,
  lockPrivateChannelImportScope,
  PRIVATE_CHANNEL_IMPORT_EXPIRY_MS,
  PRIVATE_CHANNEL_IMPORT_OPEN,
  PrivateChannelImportAccessRevoked,
  type PrivateChannelImportScope,
  privateChannelImportStatus,
  privateChannelImportStatusSelect,
  prunePrivateChannelImportHistory,
} from './telegram-private-channel-import-store';
import { TelegramPrivateChannelImportWorker } from './telegram-private-channel-import-worker.service';

function parseInviteHash(value: string) {
  const parsed =
    typeof value === 'string' && value.length <= 300
      ? parseExactTelegramPrivateInvite(value)
      : null;
  if (!parsed)
    throw new BadRequestException(
      'Enter an exact private Telegram invite link',
    );
  return parsed.inviteHash;
}

export function privateChannelImportDigest(
  encryption: TokenEncryptionService,
  inviteHash: string,
) {
  return encryption.fingerprint(
    'telegram-private-channel-import-command',
    inviteHash,
  );
}

export function privateChannelImportCreateData(
  encryption: TokenEncryptionService,
  scope: PrivateChannelImportScope,
  clientCommandId: string,
  inviteHash: string,
  inputDigest: string,
  now: Date,
  mixed?: { id: string; index: number },
  initialSync = false,
): Prisma.TelegramPrivateChannelImportOperationUncheckedCreateInput {
  const encrypted = encryption.encrypt(inviteHash);
  return {
    ...scope,
    clientCommandId,
    inputDigest,
    requestedInitialSync: initialSync,
    inviteEncrypted: encrypted.encrypted,
    inviteIv: encrypted.iv,
    inviteAuthTag: encrypted.authTag,
    ...(mixed && { mixedImportId: mixed.id, mixedIndex: mixed.index }),
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + PRIVATE_CHANNEL_IMPORT_EXPIRY_MS),
    dueAt: now,
  };
}

@Injectable()
export class TelegramPrivateChannelImportOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly encryption: TokenEncryptionService,
    private readonly worker: TelegramPrivateChannelImportWorker,
  ) {}

  async admit(userId: string, input: TelegramPrivateChannelImportAdmission) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local Telegram bot runtime cannot admit remote background operations.',
      );
    const scope = await this.scope(userId);
    const inviteHash = parseInviteHash(input.input);
    const inputDigest = privateChannelImportDigest(this.encryption, inviteHash);
    const where = {
      workspaceId_actorUserId_clientCommandId: {
        ...scope,
        clientCommandId: input.clientCommandId,
      },
    };
    const operation = await this.prisma
      .$transaction(async (tx) => {
        await lockPrivateChannelImportScope(tx, scope);
        await this.assertMembership(tx, scope);
        const existing =
          await tx.telegramPrivateChannelImportOperation.findUnique({
            where,
            select: { ...privateChannelImportStatusSelect, inputDigest: true },
          });
        if (existing) {
          if (
            existing.inputDigest !== inputDigest ||
            existing.requestedInitialSync !== Boolean(input.initialSync)
          )
            throw new ConflictException(
              'Import command already identifies a different invite',
            );
          return privateChannelImportStatus(existing);
        }
        const now = await readTelegramImportClock(tx);
        validateTelegramImportCommand(
          input.clientCommandId,
          now,
          'TELEGRAM_PRIVATE_CHANNEL_IMPORT',
        );
        const count = await tx.telegramPrivateChannelImportOperation.count({
          where: { ...scope, status: { in: [...PRIVATE_CHANNEL_IMPORT_OPEN] } },
        });
        if (count >= IMPORT_OPERATION_HISTORY_LIMIT)
          throw new ConflictException('Too many open private channel imports');
        const row = await tx.telegramPrivateChannelImportOperation.create({
          data: privateChannelImportCreateData(
            this.encryption,
            scope,
            input.clientCommandId,
            inviteHash,
            inputDigest,
            now,
            undefined,
            Boolean(input.initialSync),
          ),
          select: privateChannelImportStatusSelect,
        });
        return privateChannelImportStatus(row);
      })
      .catch((error: unknown) => {
        if (!(error instanceof HttpException)) this.worker.wake();
        throw error;
      });
    if (operation.status === 'PENDING' || operation.status === 'RUNNING') {
      this.worker.wake();
    }
    return operation;
  }

  async list(userId: string) {
    const scope = await this.scope(userId);
    const active =
      await this.prisma.telegramPrivateChannelImportOperation.findMany({
        where: {
          ...scope,
          mixedImportId: null,
          status: { in: [...PRIVATE_CHANNEL_IMPORT_OPEN] },
        },
        select: privateChannelImportStatusSelect,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: IMPORT_OPERATION_HISTORY_LIMIT,
      });
    const remaining = IMPORT_OPERATION_HISTORY_LIMIT - active.length;
    const recent = remaining
      ? await this.prisma.telegramPrivateChannelImportOperation.findMany({
          where: {
            ...scope,
            mixedImportId: null,
            status: { notIn: [...PRIVATE_CHANNEL_IMPORT_OPEN] },
            id: { notIn: active.map(({ id }) => id) },
          },
          select: privateChannelImportStatusSelect,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: remaining,
        })
      : [];
    return [...active, ...recent].map(privateChannelImportStatus);
  }

  async detail(userId: string, operationId: string) {
    const scope = await this.scope(userId);
    return privateChannelImportStatus(
      await this.findOperation(this.prisma, scope, operationId),
    );
  }

  async cancel(userId: string, operationId: string) {
    const scope = await this.scope(userId);
    const result = await this.prisma
      .$transaction(async (tx) => {
        await lockPrivateChannelImportScope(tx, scope);
        await this.assertMembership(tx, scope);
        const now = await readTelegramImportClock(tx);
        const initial =
          await tx.telegramPrivateChannelImportOperation.updateMany({
            where: {
              ...scope,
              id: operationId,
              status: { in: ['PENDING', 'RUNNING'] },
              initialSync: { not: Prisma.DbNull },
            },
            data: {
              status: 'CANCELLED',
              initialSync: Prisma.DbNull,
              initialSyncResult: 'CANCELLED',
              claimToken: null,
              dueAt: null,
              updatedAt: now,
            },
          });
        if (initial.count) {
          await prunePrivateChannelImportHistory(tx, scope, now);
          return this.findOperation(tx, scope, operationId);
        }
        const result =
          await tx.telegramPrivateChannelImportOperation.updateMany({
            where: {
              ...scope,
              id: operationId,
              status: 'PENDING',
              checkOnly: false,
              initialSync: { equals: Prisma.DbNull },
            },
            data: {
              status: 'CANCELLED',
              claimToken: null,
              dueAt: null,
              inviteEncrypted: null,
              inviteIv: null,
              inviteAuthTag: null,
              updatedAt: now,
            },
          });
        if (result.count)
          await prunePrivateChannelImportHistory(tx, scope, now);
        return this.findOperation(tx, scope, operationId);
      })
      .finally(() => this.worker.wake());
    return privateChannelImportStatus(result);
  }

  async check(userId: string, operationId: string) {
    const scope = await this.scope(userId);
    const result = await this.prisma
      .$transaction(async (tx) => {
        await lockPrivateChannelImportScope(tx, scope);
        await this.assertMembership(tx, scope);
        const now = await readTelegramImportClock(tx);
        await tx.telegramPrivateChannelImportOperation.updateMany({
          where: {
            ...scope,
            id: operationId,
            status: { in: ['AWAITING_APPROVAL', 'CHECK_REQUIRED'] },
            expiresAt: { gt: now },
          },
          data: {
            status: 'PENDING',
            checkOnly: true,
            dueAt: now,
            updatedAt: now,
          },
        });
        return this.findOperation(tx, scope, operationId);
      })
      .finally(() => this.worker.wake());
    return privateChannelImportStatus(result);
  }

  private async scope(userId: string) {
    return {
      actorUserId: userId,
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
    };
  }

  private async assertMembership(
    tx: Prisma.TransactionClient,
    scope: PrivateChannelImportScope,
  ) {
    try {
      await assertPrivateChannelImportMembership(tx, scope);
    } catch (error) {
      if (!(error instanceof PrivateChannelImportAccessRevoked)) throw error;
      throw new ForbiddenException('Workspace membership changed');
    }
  }

  private async findOperation(
    db: Prisma.TransactionClient,
    scope: PrivateChannelImportScope,
    operationId: string,
  ) {
    const row = await db.telegramPrivateChannelImportOperation.findFirst({
      where: { ...scope, id: operationId },
      select: privateChannelImportStatusSelect,
    });
    if (!row)
      throw new NotFoundException('Private channel import operation not found');
    return row;
  }
}

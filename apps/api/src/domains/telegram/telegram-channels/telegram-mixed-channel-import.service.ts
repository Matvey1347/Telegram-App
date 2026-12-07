import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { TelegramMixedChannelImportAdmission } from '@telegram-system/shared';
import { parseExactTelegramPrivateInvite } from '@telegram-system/shared/telegram-private-invite';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  IMPORT_OPERATION_HISTORY_LIMIT,
  readTelegramImportClock,
  telegramImportPruneBefore,
  validateTelegramImportCommand,
} from './telegram-import-operation-time';
import {
  privateChannelImportCreateData,
  privateChannelImportDigest,
} from './telegram-private-channel-import-operations.service';
import {
  lockPrivateChannelImportScope,
  PRIVATE_CHANNEL_IMPORT_OPEN,
} from './telegram-private-channel-import-store';
import { TelegramPrivateChannelImportWorker } from './telegram-private-channel-import-worker.service';
import {
  publicChannelImportCreateData,
  publicChannelInputs,
} from './telegram-public-channel-import-operations.service';
import {
  assertPublicChannelImportMembership,
  lockPublicChannelImportScope,
  PUBLIC_CHANNEL_IMPORT_ACTIVE,
  PublicChannelImportAccessRevoked,
} from './telegram-public-channel-import-store';
import {
  activeMixedImportChildren,
  mixedChannelImportSelect,
  mixedChannelImportStatus,
  type MixedChannelImportScope,
} from './telegram-mixed-channel-import-read-model';
import { TelegramPublicChannelImportWorker } from './telegram-public-channel-import-worker.service';

@Injectable()
export class TelegramMixedChannelImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly encryption: TokenEncryptionService,
    private readonly publicWorker: TelegramPublicChannelImportWorker,
    private readonly privateWorker: TelegramPrivateChannelImportWorker,
  ) {}

  private async scope(actorUserId: string): Promise<MixedChannelImportScope> {
    return {
      actorUserId,
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(actorUserId),
    };
  }

  private wake() {
    this.publicWorker.wake();
    this.privateWorker.wake();
  }

  private async lock(
    tx: Prisma.TransactionClient,
    scope: MixedChannelImportScope,
  ) {
    await acquirePostgresTransactionLock(
      tx,
      `telegram-mixed-channel-import:${JSON.stringify([scope.workspaceId, scope.actorUserId])}`,
    );
    await lockPublicChannelImportScope(tx, scope);
    await lockPrivateChannelImportScope(tx, scope);
    try {
      await assertPublicChannelImportMembership(tx, scope);
    } catch (error) {
      if (!(error instanceof PublicChannelImportAccessRevoked)) throw error;
      throw new ForbiddenException('Workspace membership changed');
    }
  }

  private normalize(inputs: string[]) {
    if (
      !Array.isArray(inputs) ||
      !inputs.length ||
      inputs.length > 20 ||
      inputs.some((value) => typeof value !== 'string' || value.length > 300)
    )
      throw new BadRequestException(
        'Enter between one and twenty Telegram channels',
      );
    const publicInputs: string[] = [];
    const privateInputs: Array<{
      hash: string;
      digest: string;
      index: number;
    }> = [];
    const seen = new Set<string>();
    for (const [index, value] of inputs.entries()) {
      const invite = parseExactTelegramPrivateInvite(value);
      if (invite) {
        const digest = privateChannelImportDigest(
          this.encryption,
          invite.inviteHash,
        );
        const key = `private:${digest}`;
        if (seen.has(key)) continue;
        seen.add(key);
        privateInputs.push({
          hash: invite.inviteHash,
          digest,
          index: index + 1,
        });
      } else {
        const [normalized] = publicChannelInputs([value]);
        const key = `public:${normalized}`;
        if (seen.has(key)) continue;
        seen.add(key);
        publicInputs.push(normalized);
      }
    }
    return {
      publicInputs,
      privateInputs,
      inputHash: createHash('sha256')
        .update(JSON.stringify([...seen]))
        .digest('hex'),
    };
  }

  async admit(userId: string, input: TelegramMixedChannelImportAdmission) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local Telegram bot runtime cannot admit remote background operations.',
      );
    const scope = await this.scope(userId);
    const normalized = this.normalize(input.inputs);
    const result = await this.prisma
      .$transaction(async (tx) => {
        await this.lock(tx, scope);
        const prior = await tx.telegramMixedChannelImportOperation.findUnique({
          where: {
            workspaceId_actorUserId_clientCommandId: {
              ...scope,
              clientCommandId: input.clientCommandId,
            },
          },
          select: mixedChannelImportSelect,
        });
        if (prior) {
          if (prior.inputHash !== normalized.inputHash)
            throw new ConflictException(
              'Import command already identifies different channels',
            );
          return mixedChannelImportStatus(prior);
        }
        const now = await readTelegramImportClock(tx);
        validateTelegramImportCommand(
          input.clientCommandId,
          now,
          'TELEGRAM_MIXED_CHANNEL_IMPORT',
        );
        const [activeParents, openPublic, openPrivate] = await Promise.all([
          tx.telegramMixedChannelImportOperation.count({
            where: { ...scope, ...activeMixedImportChildren },
          }),
          tx.telegramPublicChannelImportOperation.count({
            where: {
              ...scope,
              status: { in: [...PUBLIC_CHANNEL_IMPORT_ACTIVE] },
            },
          }),
          tx.telegramPrivateChannelImportOperation.count({
            where: {
              ...scope,
              status: { in: [...PRIVATE_CHANNEL_IMPORT_OPEN] },
            },
          }),
        ]);
        if (
          activeParents >= IMPORT_OPERATION_HISTORY_LIMIT ||
          openPublic + Number(normalized.publicInputs.length > 0) >
            IMPORT_OPERATION_HISTORY_LIMIT ||
          openPrivate + normalized.privateInputs.length >
            IMPORT_OPERATION_HISTORY_LIMIT
        )
          throw new ConflictException('Too many active channel imports');
        const parent = await tx.telegramMixedChannelImportOperation.create({
          data: {
            ...scope,
            clientCommandId: input.clientCommandId,
            inputHash: normalized.inputHash,
            total:
              normalized.publicInputs.length + normalized.privateInputs.length,
            createdAt: now,
            updatedAt: now,
          },
          select: { id: true },
        });
        const command = () => `${now.getTime()}:${randomUUID()}`;
        if (normalized.publicInputs.length)
          await tx.telegramPublicChannelImportOperation.create({
            data: publicChannelImportCreateData(
              scope,
              command(),
              normalized.publicInputs,
              now,
              false,
              parent.id,
            ),
          });
        if (normalized.privateInputs.length)
          await tx.telegramPrivateChannelImportOperation.createMany({
            data: normalized.privateInputs.map((invite) =>
              privateChannelImportCreateData(
                this.encryption,
                scope,
                command(),
                invite.hash,
                invite.digest,
                now,
                { id: parent.id, index: invite.index },
              ),
            ),
          });
        await this.prune(tx, scope, now);
        return mixedChannelImportStatus(await this.find(tx, scope, parent.id));
      })
      .catch((error) => {
        if (!(error instanceof HttpException)) this.wake();
        throw error;
      });
    this.wake();
    return result;
  }

  private async find(
    db: Prisma.TransactionClient,
    scope: MixedChannelImportScope,
    id: string,
  ) {
    const row = await db.telegramMixedChannelImportOperation.findFirst({
      where: { ...scope, id },
      select: mixedChannelImportSelect,
    });
    if (!row) throw new NotFoundException('Channel import operation not found');
    return row;
  }

  async detail(userId: string, id: string) {
    return mixedChannelImportStatus(
      await this.find(this.prisma, await this.scope(userId), id),
    );
  }

  async list(userId: string) {
    const scope = await this.scope(userId);
    const active =
      await this.prisma.telegramMixedChannelImportOperation.findMany({
        where: { ...scope, ...activeMixedImportChildren },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: IMPORT_OPERATION_HISTORY_LIMIT,
        select: mixedChannelImportSelect,
      });
    const remaining = IMPORT_OPERATION_HISTORY_LIMIT - active.length;
    const history = remaining
      ? await this.prisma.telegramMixedChannelImportOperation.findMany({
          where: { ...scope, id: { notIn: active.map((row) => row.id) } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: remaining,
          select: mixedChannelImportSelect,
        })
      : [];
    return [...active, ...history].map(mixedChannelImportStatus);
  }

  async cancel(userId: string, id: string) {
    const scope = await this.scope(userId);
    const result = await this.prisma
      .$transaction(async (tx) => {
        await this.lock(tx, scope);
        await this.find(tx, scope, id);
        const now = await readTelegramImportClock(tx);
        await tx.telegramPublicChannelImportOperation.updateMany({
          where: {
            ...scope,
            mixedImportId: id,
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
        await tx.telegramPrivateChannelImportOperation.updateMany({
          where: {
            ...scope,
            mixedImportId: id,
            status: 'PENDING',
            checkOnly: false,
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
        return mixedChannelImportStatus(await this.find(tx, scope, id));
      })
      .finally(() => this.wake());
    return result;
  }

  private async prune(
    tx: Prisma.TransactionClient,
    scope: MixedChannelImportScope,
    now: Date,
  ) {
    const cutoff = telegramImportPruneBefore(now);
    const eligible = {
      ...scope,
      NOT: activeMixedImportChildren,
      createdAt: { lt: cutoff },
      publicImports: { none: { updatedAt: { gte: cutoff } } },
      privateImports: { none: { updatedAt: { gte: cutoff } } },
    } satisfies Prisma.TelegramMixedChannelImportOperationWhereInput;
    if (
      !(await tx.telegramMixedChannelImportOperation.findFirst({
        where: eligible,
        select: { id: true },
      }))
    )
      return;
    const retained = await tx.telegramMixedChannelImportOperation.findMany({
      where: scope,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: IMPORT_OPERATION_HISTORY_LIMIT,
      select: { id: true },
    });
    const old = await tx.telegramMixedChannelImportOperation.findMany({
      where: { ...eligible, id: { notIn: retained.map((row) => row.id) } },
      take: IMPORT_OPERATION_HISTORY_LIMIT,
      select: { id: true },
    });
    if (!old.length) return;
    const ids = old.map((row) => row.id);
    await tx.telegramPublicChannelImportOperation.deleteMany({
      where: {
        ...scope,
        mixedImportId: { in: ids },
        status: { in: ['SUCCESS', 'PARTIAL', 'FAILED', 'CANCELLED'] },
      },
    });
    await tx.telegramPrivateChannelImportOperation.deleteMany({
      where: {
        ...scope,
        mixedImportId: { in: ids },
        status: { in: ['SUCCESS', 'FAILED', 'CANCELLED'] },
      },
    });
    await tx.telegramMixedChannelImportOperation.deleteMany({
      where: { ...eligible, id: { in: ids } },
    });
  }
}

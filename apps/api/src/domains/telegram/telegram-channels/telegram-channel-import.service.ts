import { ChannelAvatarEmojiService } from './channel-avatar-emoji.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  type TelegramChannel,
  TelegramChannelDataType,
  TelegramDataSourceStatus,
  TelegramSourceType,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import {
  canonicalTelegramInviteLink,
  parseTelegramImportInput,
  telegramChannelRawPermissions,
} from '@api/telegram/shared/imports/telegram-import.helpers';
import { parseExactTelegramPrivateInvite } from '@telegram-system/shared/telegram-private-invite';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { ImportTelegramChannelDto } from './dto';
import { TelegramBroadcastStatsService } from './telegram-broadcast-stats.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelHistoricalSyncService } from './telegram-channel-historical-sync.service';
import { TelegramChannelImportPolicyService } from './telegram-channel-import-policy.service';
import { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import {
  type BulkProgressCallback,
  type PrivateChannelImportHooks,
} from './telegram-channels.internal';
import { TelegramPostMetricsService } from './telegram-post-metrics.service';
import { TelegramPostGroupStore } from './telegram-post-group.store';
import {
  assertPublicImportConnection,
  resolvePublicImportEntity,
} from './telegram-public-channel-import-account';
import { REVOKED_TELEGRAM_SESSION_MESSAGE } from '@api/telegram/shared/mtproto/telegram-session-errors';

type TelegramChannelBatchImportProgress = {
  input: string;
  success: boolean;
  channelId?: string;
  error?: string;
};

type TelegramChannelBatchImportProgressCallback = (
  item: TelegramChannelBatchImportProgress,
  current: number,
  total: number,
) => void | Promise<void>;

type PublicChannelImportHooks = {
  beforeLookup: (tx?: Prisma.TransactionClient) => Promise<void>;
  onImported: (
    tx: Prisma.TransactionClient,
    channelId: string,
    source: { id: string; telegramUserId: string | null; telegramChatId: string },
  ) => Promise<void>;
};
type ChannelImportResult = { id: string; initialSync?: unknown } & Record<
  string,
  unknown
>;

export class DuplicateChannelImportIdentity extends UnprocessableEntityException {
  constructor(kind: 'PUBLIC' | 'PRIVATE') {
    super({
      code: `TELEGRAM_${kind}_CHANNEL_IMPORT_DUPLICATE_IDENTITY`,
      message:
        'Multiple workspace records match this Telegram channel. Review those records before importing again.',
    });
  }
}

function isImportedChannelRecord(
  value: unknown,
): value is { id: string; kind?: unknown } & Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string'
  );
}

@Injectable()
export class TelegramChannelImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelAccessService: TelegramChannelAccessService,
    private readonly telegramChannelImportPolicyService: TelegramChannelImportPolicyService,
    private readonly telegramChannelCatalogService: TelegramChannelCatalogService,
    private readonly telegramChannelHistoricalSyncService: TelegramChannelHistoricalSyncService,
    private readonly telegramPostMetricsService: TelegramPostMetricsService,
    private readonly telegramBroadcastStatsService: TelegramBroadcastStatsService,
    private readonly telegramChannelImportPreparationService: TelegramChannelImportPreparationService,
    private readonly telegramPostGroupStore: TelegramPostGroupStore,
    private readonly avatarEmojis?: ChannelAvatarEmojiService,
  ) {}
  private readonly logger = new Logger('TelegramChannelsService');

  async importChannels(
    userId: string,
    inputs: string[],
    onProgress?: TelegramChannelBatchImportProgressCallback,
  ): Promise<{
    channels: unknown[];
    failures: Array<{ input: string; error: string }>;
  }> {
    const uniqueInputs = [
      ...new Set(inputs.map((input) => input.trim())),
    ].filter(Boolean);
    const channels: unknown[] = [];
    const failures: Array<{ input: string; error: string }> = [];

    for (const [index, input] of uniqueInputs.entries()) {
      try {
        const imported: unknown = await this.importChannel(
          userId,
          { input },
          undefined,
          { runInitialSync: false },
        );
        if (!isImportedChannelRecord(imported)) {
          throw new BadRequestException(
            'Telegram did not return a valid channel after import.',
          );
        }
        channels.push(imported);
        await onProgress?.(
          { input, success: true, channelId: imported.id },
          index + 1,
          uniqueInputs.length,
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'Telegram channel import failed.';
        failures.push({ input, error: message });
        await onProgress?.(
          { input, success: false, error: message },
          index + 1,
          uniqueInputs.length,
        );
      }
    }

    return { channels, failures };
  }

  async importChannel(
    userId: string,
    dto: ImportTelegramChannelDto,
    onProgress?: BulkProgressCallback,
    options: {
      runInitialSync?: boolean;
      publicImport?: PublicChannelImportHooks;
      privateImport?: PrivateChannelImportHooks;
    } = {},
  ): Promise<ChannelImportResult> {
    const publicImport = options.publicImport;
    const durableImport = publicImport ?? options.privateImport;
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const scope = { workspaceId, actorUserId: userId };
    const accounts =
      await this.telegramChannelImportPreparationService.connectedAccounts(
        workspaceId,
        userId,
      );
    const rawInput = dto.input ?? dto.username;
    const importInput = parseTelegramImportInput(rawInput || '');
    if (
      importInput.type === 'invite' &&
      !parseExactTelegramPrivateInvite(rawInput || '')
    )
      throw new BadRequestException(
        'Enter an exact private Telegram invite link.',
      );
    if (publicImport && importInput.type === 'invite')
      throw new BadRequestException(
        'Use private invite import for channels that require joining.',
      );
    if (options.privateImport && importInput.type !== 'invite')
      throw new BadRequestException(
        'Only a private Telegram invite can be imported here.',
      );
    const steps =
      this.telegramChannelImportPreparationService.importProgressSteps(
        importInput.type,
      );
    await this.telegramChannelImportPreparationService.notifyImportProgress(
      onProgress,
      steps,
      0,
    );
    if (importInput.type === 'invite') {
      await this.telegramChannelImportPreparationService.notifyImportProgress(
        onProgress,
        steps,
        1,
      );
    }
    await this.telegramChannelImportPreparationService.notifyImportProgress(
      onProgress,
      steps,
      importInput.type === 'invite' ? 2 : 1,
    );
    const { account, info } = publicImport
      ? await resolvePublicImportEntity(
          this.prisma,
          this.telegramChannelImportPreparationService,
          accounts,
          importInput,
          publicImport.beforeLookup,
        )
      : await this.resolveLegacyImportEntity(
          accounts,
          importInput,
          scope,
          options.privateImport,
        );
    const username = this.telegramChannelsSupportService.normalizeUsername(
      info.username,
    );
    if (info.kind === 'person') {
      throw new BadRequestException('Choose a Telegram channel to import.');
    }
    const telegramChatId = normalizeTelegramChannelId(info.telegramChatId);
    if (!telegramChatId) {
      throw new BadRequestException(
        'Could not resolve a real Telegram channel for import.',
      );
    }
    const defaultCutoff = new Date();
    const rawPermissions =
      info.isCreator !== undefined || info.adminRights !== undefined
        ? telegramChannelRawPermissions(info)
        : undefined;
    const normalized = rawPermissions
      ? this.sourceAccessService.normalizeMtprotoPermissions(rawPermissions)
      : undefined;
    const writeAccess = (channelId: string, tx?: Prisma.TransactionClient) => {
      if (!normalized || !rawPermissions) return;
      const input = {
        workspaceId,
        channelId,
        sourceId: account.id,
        sourceType: TelegramSourceType.MTPROTO,
        role: normalized.role,
        permissions: normalized.permissions,
        rawPermissions,
      };
      return tx
        ? this.sourceAccessService.upsertAccess(input, tx)
        : this.sourceAccessService.upsertAccess(input);
    };
    const identity = this.telegramChannelAccessService.channelIdentityPatch({
      ...info,
      inviteLink:
        importInput.type === 'invite'
          ? canonicalTelegramInviteLink(importInput.inviteHash)
          : info.inviteLink || undefined,
    });
    await this.telegramChannelImportPolicyService.ensureStorageAvailable();
    await this.telegramChannelImportPreparationService.notifyImportProgress(
      onProgress,
      steps,
      importInput.type === 'invite' ? 3 : 2,
    );
    const channel = await this.prisma.$transaction(async (tx) => {
      await options.privateImport?.assertOwner(tx);
      await acquirePostgresTransactionLock(
        tx,
        JSON.stringify([
          'telegram-channel-import',
          workspaceId,
          telegramChatId,
        ]),
      );
      if (publicImport) await assertPublicImportConnection(tx, account);
      if (importInput.type === 'invite') {
        await this.telegramChannelImportPreparationService.assertPrivateImportConnection(
          tx,
          scope,
          account,
        );
      }
      const matchingChannels =
        await this.telegramChannelImportPreparationService.findMatchingChannels(
          workspaceId,
          username,
          telegramChatId,
          tx,
          durableImport ? 'reject' : 'merge',
        );
      if (durableImport && matchingChannels.length > 1)
        throw new DuplicateChannelImportIdentity(
          publicImport ? 'PUBLIC' : 'PRIVATE',
        );
      if (
        !info.isCreator &&
        !info.adminRights &&
        !matchingChannels.some(
          (candidate) =>
            normalizeTelegramChannelId(candidate.telegramChatId) ===
              telegramChatId && candidate.adminLinks.length > 0,
        )
      )
        throw new BadRequestException(
          'A connected Telegram account must be an administrator of the channel.',
        );
      const existing =
        this.telegramChannelImportPreparationService.pickCanonicalChannel(
          matchingChannels,
        );
      const importPolicy =
        await this.telegramChannelImportPolicyService.resolveImportPolicy(
          {
            workspaceId,
            channelId: existing?.id ?? null,
            input: dto,
            existing,
            defaultNow: defaultCutoff,
          },
          tx,
        );
      const payload = {
        ...identity,
        ...importPolicy,
        sourceType: 'telegram',
        lastPublicSyncedAt: defaultCutoff,
      };
      let persisted: TelegramChannel;
      if (!existing) {
        persisted = await tx.telegramChannel.create({
          data: {
            workspaceId,
            ...payload,
          },
        });
      } else {
        const duplicateIds = matchingChannels
          .filter((candidate) => candidate.id !== existing.id)
          .map((candidate) => candidate.id);
        try {
          persisted = await tx.telegramChannel.update({
            where: {
              id: existing.id,
              workspaceId,
              telegramChatId: existing.telegramChatId,
            },
            data: { ...payload, isActive: true },
          });
        } catch (error) {
          if (
            !(error instanceof Prisma.PrismaClientKnownRequestError) ||
            error.code !== 'P2025'
          )
            throw error;
          throw new ConflictException(
            'Channel identity changed during import; retry the import.',
          );
        }
        await this.telegramChannelImportPreparationService.mergeDuplicateChannels(
          tx,
          workspaceId,
          existing.id,
          duplicateIds,
        );
      }
      await this.telegramPostGroupStore.ensureRequiredChannelSystemGroups(
        tx,
        workspaceId,
        persisted.id,
      );
      if (publicImport || importInput.type === 'invite')
        await writeAccess(persisted.id, tx);
      await durableImport?.onImported(tx, persisted.id, { id: account.id, telegramUserId: account.telegramUserId ?? null, telegramChatId: persisted.telegramChatId ?? telegramChatId });
      return persisted;
    });
    const metadata = {
      source: 'channel_import',
      inputType: importInput.type,
      joinedByInvite: Boolean(info.joinedByInvite),
    };
    const recordSource = () =>
      this.sourceAccessService.recordDataSource({
        workspaceId,
        channelId: channel.id,
        sourceId: account.id,
        sourceType: TelegramSourceType.MTPROTO,
        dataType: TelegramChannelDataType.CHANNEL_INFO,
        status: TelegramDataSourceStatus.SUCCESS,
        sourceDisplayName:
          this.telegramChannelAccessService.sourceDisplayName(account),
        metadata,
      });
    const enqueueAvatar = () =>
      normalized?.role === 'OWNER'
        ? this.avatarEmojis?.enqueueInitial(workspaceId, channel.id)
        : undefined;
    if (durableImport) {
      // The outcome is already durable and visible to the user. Waiting here
      // bounds in-process follow-up work without holding its transaction open.
      const results = await Promise.allSettled([
        enqueueAvatar(),
        recordSource(),
      ]);
      if (results.some((result) => result.status === 'rejected'))
        this.logger.warn('Channel import follow-up could not be completed');
      return { id: channel.id, initialSync: { success: true, skipped: true } };
    }
    if (importInput.type !== 'invite') await writeAccess(channel.id);
    await enqueueAvatar();
    await recordSource();
    await this.telegramChannelImportPreparationService.notifyImportProgress(
      onProgress,
      steps,
      importInput.type === 'invite' ? 4 : 3,
    );
    const importedChannel = (await this.telegramChannelCatalogService.findOne(
      userId,
      channel.id,
    )) as { id: string } & Record<string, unknown>;
    const initialSync =
      options.runInitialSync === false
        ? { success: true, skipped: true }
        : await this.telegramChannelImportPreparationService.runInitialImportBackfill(
            {
              userId,
              workspaceId,
              channelId: channel.id,
              accountId: account.id,
            },
          );
    this.logger.log(
      `Imported Telegram entity: kind=${info.kind} chatId=${info.telegramChatId} joinedByInvite=${Boolean(info.joinedByInvite)} backfillSuccess=${Boolean(initialSync?.success)}`,
    );
    return { ...importedChannel, initialSync };
  }

  private async resolveLegacyImportEntity(
    accounts: Awaited<
      ReturnType<TelegramChannelImportPreparationService['connectedAccounts']>
    >,
    input: Parameters<
      TelegramChannelImportPreparationService['resolveImportEntity']
    >[1],
    scope: { workspaceId: string; actorUserId: string },
    hooks?: PrivateChannelImportHooks,
  ) {
    if (input.type === 'invite')
      return this.telegramChannelImportPreparationService.resolvePrivateImportEntity(
        scope,
        accounts,
        input,
        hooks,
      );
    for (const account of accounts) {
      try {
        this.logger.log(
          `Importing Telegram source: inputType=${input.type} account=${account.id}`,
        );
        const entity =
          await this.telegramChannelImportPreparationService.resolveImportEntity(
            account,
            input,
          );
        return {
          account,
          info: this.telegramChannelImportPreparationService.ensureImportableChannelEntity(
            entity,
            input.type,
          ),
        };
      } catch (error) {
        if (
          !(await this.telegramChannelImportPreparationService.markInvalidSession(
            account.id,
            error,
          ))
        )
          throw error;
      }
    }
    throw new BadRequestException(REVOKED_TELEGRAM_SESSION_MESSAGE);
  }

  importPublicChannel(
    userId: string,
    input: string,
    hooks: PublicChannelImportHooks,
  ) {
    return this.importChannel(userId, { input }, undefined, {
      runInitialSync: false,
      publicImport: hooks,
    });
  }

  importPrivateChannel(
    userId: string,
    input: string,
    hooks: PrivateChannelImportHooks,
  ) {
    return this.importChannel(userId, { input }, undefined, {
      runInitialSync: false,
      privateImport: hooks,
    });
  }
}

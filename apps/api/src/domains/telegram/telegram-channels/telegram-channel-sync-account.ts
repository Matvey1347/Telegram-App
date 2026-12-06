import { BadRequestException } from '@nestjs/common';
import {
  TelegramChannelDataType,
  TelegramSourceType,
  TelegramUserAccountStatus,
} from '@prisma/client';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import type { ResolvedTelegramEntity } from '@api/telegram/shared/imports/telegram-import.helpers';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  PublicInfoAccountRateLimit,
  type PublicInfoAccount,
} from './telegram-public-info-observation';

export type VerifiedSyncAccountOptions = {
  readOnly?: boolean;
  allowedAccountIds?: ReadonlySet<string>;
  beforeLookup?: (accountId: string) => Promise<void>;
  expectedTelegramUserId?: string;
};

type Dependencies = {
  prisma: PrismaService;
  sources: TelegramSourceAccessService;
  mtproto: TelegramMtprotoClient;
  connectedAccount: TelegramChannelAccessService['connectedAccount'];
  accountCredentials: TelegramChannelAccessService['accountCredentials'];
  channelReference: TelegramChannelAccessService['mtprotoChannelReference'];
  normalizeChatId: (id?: string | null) => string | null;
};

export async function verifiedTelegramSyncAccount(
  deps: Dependencies,
  workspaceId: string,
  channel: {
    id: string;
    telegramChatId: string | null;
    username: string | null;
  },
  dataType: TelegramChannelDataType,
  requestedAccountId: string | undefined,
  accessReads: Map<string, Promise<ResolvedTelegramEntity>>,
  options?: VerifiedSyncAccountOptions,
) {
  const sources = (
    await deps.sources.sourcesForChannel(workspaceId, channel.id)
  ).filter((source) => source.sourceType === TelegramSourceType.MTPROTO);
  const permission =
    dataType === TelegramChannelDataType.INVITE_LINKS
      ? 'canManageInviteLinks'
      : dataType === TelegramChannelDataType.STATS
        ? 'canViewStats'
        : undefined;
  const score = (source: (typeof sources)[number]) =>
    deps.sources.scoreSource(source, dataType) +
    (permission && source.permissions[permission] ? 200 : 0);
  const ranked = sources
    .sort((a, b) => score(b) - score(a))
    .map((source) => source.sourceId);
  const candidates = (
    requestedAccountId
      ? [requestedAccountId]
      : [...new Set([...ranked, ...(options?.allowedAccountIds ?? [])])]
  ).filter(
    (id) => !options?.allowedAccountIds || options.allowedAccountIds.has(id),
  );
  if (options?.readOnly && candidates.length > 5) candidates.length = 5;
  // Cached source records can lag after a change of channel ownership.
  // Only discover unrecorded workspace accounts when known sources fail.
  let discovered = false;
  for (
    let index = 0;
    index < candidates.length ||
    (!requestedAccountId &&
      !options?.allowedAccountIds &&
      dataType === TelegramChannelDataType.INVITE_LINKS &&
      !discovered);
    index += 1
  ) {
    if (index === candidates.length) {
      discovered = true;
      const accounts =
        await deps.prisma.telegramUserAccountIntegration.findMany({
          where: {
            workspaceId,
            isActive: true,
            status: TelegramUserAccountStatus.connected,
            sessionEncrypted: { not: null },
            id: { notIn: candidates },
          },
          select: { id: true },
        });
      candidates.push(...accounts.map(({ id }) => id));
      if (index === candidates.length) break;
    }
    const id = candidates[index];
    await options?.beforeLookup?.(id);
    let currentAccount: PublicInfoAccount | undefined;
    try {
      const account = await deps.connectedAccount(workspaceId, channel.id, id);
      currentAccount = account;
      if (
        options?.readOnly &&
        (!account.telegramUserId ||
          (options.expectedTelegramUserId &&
            account.telegramUserId !== options.expectedTelegramUserId))
      )
        continue;
      let observed = accessReads.get(id);
      const needsAccessWrite = !observed;
      if (!observed) {
        observed = deps.mtproto.getPublicChannelInfo({
          ...deps.accountCredentials(account),
          channel: deps.channelReference(channel),
          accessOnly: true,
          ...(options?.readOnly
            ? {
                readOnly: true,
                expectedTelegramUserId: account.telegramUserId!,
              }
            : {}),
        });
        accessReads.set(id, observed);
      }
      const info = await observed;
      if (
        info.kind !== 'channel' ||
        (channel.telegramChatId &&
          deps.normalizeChatId(info.telegramChatId) !==
            deps.normalizeChatId(channel.telegramChatId))
      )
        continue;
      const rawPermissions = {
        isCreator: Boolean(info.isCreator),
        adminRights: info.adminRights ?? null,
        canViewStats: info.canViewStats ?? null,
      };
      const access = deps.sources.normalizeMtprotoPermissions(rawPermissions);
      const prior = sources.find((source) => source.sourceId === id);
      if (
        !options?.readOnly &&
        needsAccessWrite &&
        (prior?.role !== access.role ||
          Object.entries(access.permissions).some(
            ([key, value]) => prior.permissions[key] !== value,
          ))
      ) {
        await deps.sources.upsertAccess({
          workspaceId,
          channelId: channel.id,
          sourceId: id,
          sourceType: TelegramSourceType.MTPROTO,
          ...access,
          rawPermissions,
        });
      }
      if (
        dataType === TelegramChannelDataType.INVITE_LINKS &&
        !access.permissions.canManageInviteLinks
      )
        continue;
      if (
        dataType === TelegramChannelDataType.STATS &&
        info.canViewStats !== true
      )
        continue;
      return account;
    } catch (error) {
      // A failed lookup does not prove access was revoked.
      const wait = getTelegramFloodWaitSeconds(error);
      if (options?.readOnly && currentAccount?.telegramUserId && wait !== null)
        throw new PublicInfoAccountRateLimit(
          currentAccount.id,
          currentAccount.telegramUserId,
          wait * 1000,
        );
    }
  }
  throw new BadRequestException(
    `No connected Telegram account verified for ${dataType}`,
  );
}

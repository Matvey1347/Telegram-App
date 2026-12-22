import { TelegramSourceType, TelegramUserAccountStatus } from '@prisma/client';
import type { TelegramPublishingCapabilities } from '@telegram-system/shared';
import type { PrismaService } from '@api/prisma/prisma.service';
import { orderedMtprotoPublishingSources } from './telegram-publishing-source-order';
import {
  BOT_API_CAPTION_LIMIT,
  BOT_API_MESSAGE_LIMIT,
  builtInSystemBotDisplayName,
  isBuiltInSystemBotSource,
} from './telegram-source-access.types';
import {
  telegramAccountDisplayName,
  telegramBotDisplayName,
} from './telegram-source-display-name';

export async function publicationSourceSelectionReadModel(
  prisma: PrismaService,
  workspaceId: string,
  channelIds: string[],
): Promise<Map<string, TelegramPublishingCapabilities>> {
  const uniqueChannelIds = [...new Set(channelIds.filter(Boolean))];
  if (!uniqueChannelIds.length) return new Map();

  const rows = await prisma.telegramChannelSourceAccess.findMany({
    where: { workspaceId, channelId: { in: uniqueChannelIds } },
    orderBy: [{ role: 'asc' }, { updatedAt: 'desc' }],
  });
  const [bots, accounts] = await Promise.all([
    prisma.telegramBotIntegration.findMany({
      where: {
        workspaceId,
        isActive: true,
        id: {
          in: rows
            .filter((row) => row.sourceType === TelegramSourceType.BOT)
            .map((row) => row.sourceId),
        },
      },
      include: {
        runtimeInstances: {
          orderBy: { environment: 'desc' },
          take: 1,
        },
      },
    }),
    prisma.telegramUserAccountIntegration.findMany({
      where: {
        workspaceId,
        isActive: true,
        mtprotoPublishingEnabled: true,
        status: TelegramUserAccountStatus.connected,
        sessionEncrypted: { not: null },
        sessionIv: { not: null },
        sessionAuthTag: { not: null },
        id: {
          in: rows
            .filter((row) => row.sourceType === TelegramSourceType.MTPROTO)
            .map((row) => row.sourceId),
        },
      },
      select: {
        id: true,
        label: true,
        username: true,
        phoneMasked: true,
        firstName: true,
        lastName: true,
        photoUrl: true,
        isPremium: true,
        captionLengthMax: true,
        messageLengthMax: true,
        premiumCheckedAt: true,
        lastCheckedAt: true,
        isPriorityPublisher: true,
        premiumCapabilities: true,
      },
    }),
  ]);

  const botById = new Map(bots.map((bot) => [bot.id, bot]));
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const result = new Map<string, TelegramPublishingCapabilities>();

  for (const channelId of uniqueChannelIds) {
    const canPublishInlineButtons = rows.some(
      (row) =>
        row.channelId === channelId &&
        row.sourceType === TelegramSourceType.BOT &&
        row.canPostMessages &&
        (botById.has(row.sourceId) || isBuiltInSystemBotSource(row.sourceId)),
    );
    const preferredMtprotoSource = orderedMtprotoPublishingSources(
      rows
        .filter(
          (row) => row.channelId === channelId && accountById.has(row.sourceId),
        )
        .map((row) => ({
          ...row,
          permissions: { canPostMessages: row.canPostMessages },
          accountLastCheckedAt: accountById.get(row.sourceId)?.lastCheckedAt,
          isPriorityPublisher: accountById.get(row.sourceId)
            ?.isPriorityPublisher,
        })),
    )[0];
    const preferredSource =
      preferredMtprotoSource ??
      rows.find(
        (row) =>
          row.channelId === channelId &&
          row.sourceType === TelegramSourceType.BOT &&
          row.canPostMessages &&
          (botById.has(row.sourceId) || isBuiltInSystemBotSource(row.sourceId)),
      ) ??
      null;

    if (!preferredSource) {
      result.set(channelId, {
        source: null,
        captionLengthMax: BOT_API_CAPTION_LIMIT,
        messageLengthMax: BOT_API_MESSAGE_LIMIT,
        maxUploadFileSizeMb: null,
        supportsCustomEmoji: false,
        canPublishInlineButtons,
        checkedAt: null,
        isFallback: true,
      });
      continue;
    }

    if (preferredSource.sourceType === TelegramSourceType.BOT) {
      const bot = botById.get(preferredSource.sourceId);
      result.set(channelId, {
        source: {
          sourceId: preferredSource.sourceId,
          sourceType: 'BOT',
          displayName: isBuiltInSystemBotSource(preferredSource.sourceId)
            ? builtInSystemBotDisplayName(preferredSource.sourceId)
            : telegramBotDisplayName(bot),
          avatarUrl: null,
          isPremium: false,
        },
        captionLengthMax: BOT_API_CAPTION_LIMIT,
        messageLengthMax: BOT_API_MESSAGE_LIMIT,
        maxUploadFileSizeMb: null,
        supportsCustomEmoji: false,
        canPublishInlineButtons,
        checkedAt: null,
        isFallback: false,
      });
      continue;
    }

    const account = accountById.get(preferredSource.sourceId);
    const premiumCapabilities =
      (account?.premiumCapabilities as
        | {
            maxUploadFileSizeMb?: number;
            supportsCustomEmoji?: boolean;
            limitsSource?: string;
          }
        | null
        | undefined) ?? null;

    result.set(channelId, {
      source: {
        sourceId: preferredSource.sourceId,
        sourceType: 'MTPROTO',
        displayName: telegramAccountDisplayName(account),
        avatarUrl: account?.photoUrl ?? null,
        isPremium: Boolean(account?.isPremium),
      },
      captionLengthMax: account?.captionLengthMax ?? BOT_API_CAPTION_LIMIT,
      messageLengthMax: account?.messageLengthMax ?? BOT_API_MESSAGE_LIMIT,
      maxUploadFileSizeMb: premiumCapabilities?.maxUploadFileSizeMb ?? null,
      supportsCustomEmoji: Boolean(
        premiumCapabilities?.supportsCustomEmoji ?? account?.isPremium,
      ),
      canPublishInlineButtons,
      checkedAt: account?.premiumCheckedAt?.toISOString() ?? null,
      isFallback: premiumCapabilities?.limitsSource === 'fallback',
    });
  }

  return result;
}

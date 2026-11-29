import {
  crmMessageCustomEmojiIds,
  type CrmReactionAssetsResponse,
  type ResolvedEmoji,
} from '@telegram-system/shared';
import { HttpException, Injectable, Logger, Optional } from '@nestjs/common';
import { crmLocalReactionAssetsEnabled } from '../../../config/deployment-config';
import { TelegramBotReactionAssets } from '@api/telegram/shared/bot/telegram-bot-reaction-assets';
import { TelegramSystemBotConfigService } from '../telegram-system-bot/telegram-system-bot-config.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramCrmChatAccess } from './telegram-crm-chat-access.service';
import { TelegramCrmRuntimeManager } from './telegram-crm-runtime-manager.service';

import { TelegramCrmEmojiCache } from './telegram-crm-emoji-cache.service';

@Injectable()
export class TelegramCrmReactionAssetsService {
  private readonly logger = new Logger(TelegramCrmReactionAssetsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramCrmChatAccess,
    private readonly runtime: TelegramCrmRuntimeManager,
    @Optional() private readonly botAssets?: TelegramBotReactionAssets,
    @Optional() private readonly botConfig?: TelegramSystemBotConfigService,
    @Optional() private readonly cache?: TelegramCrmEmojiCache,
  ) {}

  async get(
    userId: string,
    conversationId: string,
    messageIds: string[],
    signal?: AbortSignal,
    documentIds?: string[],
  ): Promise<CrmReactionAssetsResponse> {
    const { row } = await this.access.conversation(userId, conversationId);
    const messages = await this.prisma.telegramCrmMessage.findMany({
      where: {
        workspaceId: row.workspaceId,
        conversationId,
        id: { in: [...new Set(messageIds)].slice(0, 50) },
        deletedAt: null,
      },
      select: { contentMetadata: true },
      take: 50,
    });
    const ids = new Set(
      messages.flatMap((message) =>
        crmMessageCustomEmojiIds(message.contentMetadata),
      ),
    );
    if (documentIds) {
      const requested = new Set(documentIds);
      for (const id of ids) if (!requested.has(id)) ids.delete(id);
    }
    if (!ids.size) return { items: {} };
    const requested = [...ids].slice(0, 50);
    const cached: Record<string, ResolvedEmoji> =
      (await this.cache?.read(row.workspaceId, requested).catch(() => ({}))) ??
      {};
    let missing = requested.filter((id) => !cached[id]);
    if (missing.length === 0 || signal?.aborted) {
      await this.access.conversation(userId, conversationId);
      return { items: cached };
    }

    let fromBot: Record<string, ResolvedEmoji> = {};
    let fromAccount: Record<string, ResolvedEmoji> = {};
    const token = crmLocalReactionAssetsEnabled()
      ? this.botConfig?.localToken
      : undefined;
    if (token && this.botAssets) {
      fromBot = await this.botAssets
        .get(token, missing, signal)
        .catch(() => ({}));
      missing = missing.filter((id) => !fromBot[id]);
    }

    if (missing.length && !signal?.aborted) {
      try {
        fromAccount = await this.runtime.withAccountHandle(
          row.workspaceId,
          row.mtprotoAccountId,
          'sync',
          async (handle) => {
            await this.access.conversation(userId, conversationId);
            if (signal?.aborted || !handle.getReactionAssets) return {};
            return handle.getReactionAssets(missing, signal);
          },
        );
      } catch (error) {
        // A disabled or leased MTProto session is normal in a development
        // snapshot. Conversation authorization is still rechecked below.
        if (
          !signal?.aborted &&
          (!(error instanceof HttpException) || error.getStatus() >= 500)
        ) {
          this.logger.debug(
            'CRM custom emoji transport temporarily unavailable',
          );
        }
      }
    }
    await this.access.conversation(userId, conversationId);
    const downloaded: Record<string, ResolvedEmoji> = {
      ...fromAccount,
      ...fromBot,
    };
    if (this.cache && !signal?.aborted) {
      await this.cache
        .store(row.workspaceId, downloaded)
        .catch(() =>
          this.logger.warn('Unable to cache downloaded CRM custom emoji'),
        );
    }
    const items: Record<string, ResolvedEmoji> = {};
    let bytes = 0;
    for (const id of requested) {
      const item = cached[id] ?? downloaded[id];
      if (!item) continue;
      bytes += Buffer.byteLength(JSON.stringify(item));
      if (bytes > 8 * 1024 * 1024) break;
      items[id] = item;
    }
    return { items };
  }
}

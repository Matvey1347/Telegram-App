import { Injectable } from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { isTelegramMessageAlreadyAbsent } from '@api/telegram/shared/core/telegram-deletion-policy';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import type { ManagedPostRemovalGuard } from './telegram-managed-post-removal-deadline';

const BOT_DELETE_BATCH_SIZE = 100;

export type ManagedPostDeletionSource = {
  sourceId: string;
  sourceType: TelegramSourceType;
  permissions: { canDeleteMessages: boolean };
};

type DeletionChannel = {
  username: string | null;
  telegramChatId: string | null;
  inviteLink: string | null;
  telegramAccessHash: string | null;
};

@Injectable()
export class TelegramManagedPostRemoteDeleteExecutor {
  constructor(
    private readonly access: TelegramChannelAccessService,
    private readonly botApi: TelegramBotApiClient,
    private readonly mtproto: TelegramMtprotoClient,
  ) {}

  async deleteMessages(input: {
    workspaceId: string;
    channelId: string;
    channel: DeletionChannel;
    source: ManagedPostDeletionSource;
    rawMessageIds: string[];
    guard: ManagedPostRemovalGuard;
  }) {
    const messageIds = [
      ...new Set(input.rawMessageIds.map(Number).filter(Number.isSafeInteger)),
    ];
    const noFailures = new Map<number, string>();
    if (!messageIds.length) return noFailures;
    if (input.source.sourceType === TelegramSourceType.BOT) {
      await this.deleteViaBot(
        input.workspaceId,
        input.channel,
        input.source.sourceId,
        messageIds,
        input.guard,
      );
      return noFailures;
    }
    return this.deleteViaMtprotoWithIsolation(input, input.source, messageIds);
  }

  private async deleteViaBot(
    workspaceId: string,
    channel: DeletionChannel,
    sourceId: string,
    messageIds: number[],
    guard: ManagedPostRemovalGuard,
  ) {
    const token = await this.access.botTokenForSource(workspaceId, sourceId);
    const chatId = this.access.botChatId(channel);
    if (!chatId) throw new Error('Channel has no Telegram chat reference');
    for (
      let index = 0;
      index < messageIds.length;
      index += BOT_DELETE_BATCH_SIZE
    ) {
      const batch = await guard.keep(
        messageIds.slice(index, index + BOT_DELETE_BATCH_SIZE),
      );
      if (!batch.length) continue;
      try {
        await this.botApi.call<boolean>(token, 'deleteMessages', {
          chat_id: chatId,
          message_ids: batch,
        });
        guard.removed(batch);
      } catch (bulkError) {
        if (isTelegramMessageAlreadyAbsent(bulkError)) {
          guard.removed(batch);
          continue;
        }
        for (const messageId of batch) {
          if (!(await guard.keep([messageId])).length) continue;
          try {
            await this.botApi.deleteMessage(token, {
              chat_id: chatId,
              message_id: messageId,
            });
          } catch (error) {
            if (!isTelegramMessageAlreadyAbsent(error, { singleMessage: true }))
              throw error;
          }
          guard.removed([messageId]);
        }
      }
    }
  }

  private async deleteViaMtprotoWithIsolation(
    input: {
      workspaceId: string;
      channelId: string;
      channel: DeletionChannel;
      guard: ManagedPostRemovalGuard;
    },
    source: ManagedPostDeletionSource,
    messageIds: number[],
  ) {
    const account = await this.access.connectedAccount(
      input.workspaceId,
      input.channelId,
      source.sourceId,
    );
    const { guard } = input;
    // The transport can ask Telegram twice, so it asks the guard as well.
    const request = async (ids: number[]) => {
      const gone = await this.mtproto.deletePublishedMessages({
        ...this.access.accountCredentials(account),
        channel: this.access.mtprotoChannelReference(input.channel),
        messageIds: ids.map(String),
        keep: async (asked) =>
          (await guard.keep(asked.map(Number))).map(String),
      });
      guard.removed(gone.map(Number));
    };
    const batch = await guard.keep(messageIds);
    if (!batch.length) return new Map<number, string>();
    try {
      await request(batch);
      return new Map<number, string>();
    } catch (bulkError) {
      if (!isTelegramMessageAlreadyAbsent(bulkError, { singleMessage: true }))
        throw bulkError;
    }
    const failures = new Map<number, string>();
    for (const messageId of batch) {
      if (!(await guard.keep([messageId])).length) continue;
      try {
        await request([messageId]);
      } catch (error) {
        if (!isTelegramMessageAlreadyAbsent(error, { singleMessage: true })) {
          failures.set(
            messageId,
            error instanceof Error ? error.message : String(error),
          );
          continue;
        }
        guard.removed([messageId]);
      }
    }
    return failures;
  }
}

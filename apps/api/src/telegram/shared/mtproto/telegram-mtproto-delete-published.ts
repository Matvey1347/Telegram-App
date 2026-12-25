import { BadRequestException } from '@nestjs/common';
import { Api } from 'telegram';
import type { StoredTelegramChannelReference } from './telegram-mtproto-client-types';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';

export type TelegramDeletePublishedParams = {
  apiId: string;
  apiHash: string;
  session: string;
  channelRef?: string;
  channel?: StoredTelegramChannelReference;
  messageIds: string[];
  /**
   * Asked right before every deletion request, the retry included: which
   * messages may still go.
   */
  keep?: (messageIds: string[]) => Promise<string[]>;
};

/** Returns the messages that are gone. */
export async function deleteTelegramPublishedMessages(
  context: Pick<
    TelegramMtprotoClient,
    'closeClient' | 'createClient' | 'resolveStoredChannel'
  >,
  params: TelegramDeletePublishedParams,
): Promise<string[]> {
  const client = await context.createClient(params);
  try {
    const deleteFrom = async (channel?: StoredTelegramChannelReference) => {
      const resolved = channel
        ? await context.resolveStoredChannel(client, channel)
        : null;
      if (
        resolved &&
        !resolved.channel.isCreator &&
        !resolved.channel.adminRights?.deleteMessages
      ) {
        throw new BadRequestException(
          'The selected Telegram account no longer has delete rights.',
        );
      }
      const peer =
        resolved?.peer ??
        (await client.getInputEntity(params.channelRef as string));
      const messageIds = params.keep
        ? await params.keep(params.messageIds)
        : params.messageIds;
      if (!messageIds.length) return [];
      await client.invoke(
        new Api.channels.DeleteMessages({
          channel: peer,
          id: messageIds.map(Number).filter(Number.isFinite),
        }),
      );
      return messageIds;
    };
    try {
      return await deleteFrom(params.channel);
    } catch (error) {
      // The API explicitly rejected the peer. Resolve the same channel for
      // this account before a single retry, with no other message IDs.
      if (
        !params.channel?.telegramAccessHash ||
        (error as { errorMessage?: string })?.errorMessage !== 'CHANNEL_INVALID'
      )
        throw error;
      return await deleteFrom({ ...params.channel, telegramAccessHash: null });
    }
  } finally {
    await context.closeClient(client);
  }
}

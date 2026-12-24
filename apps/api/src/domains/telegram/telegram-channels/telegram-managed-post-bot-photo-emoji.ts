import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.client';
import type { BotMessageEntity } from './telegram-channels.internal';

interface PhotoAck {
  message_id: number;
  caption_entities?: BotMessageEntity[];
}

export async function sendBotPhotoWithEmoji(
  body: Record<string, unknown> & { caption_entities: BotMessageEntity[] },
  send: (body: Record<string, unknown>) => Promise<PhotoAck>,
  beforeFallback: () => Promise<void>,
) {
  const expected = body.caption_entities.filter(
    (entity) => entity.type === 'custom_emoji',
  );
  let ack: PhotoAck;
  try {
    ack = await send(body);
  } catch (error) {
    if (
      !expected.length ||
      !(error instanceof TelegramBotApiError) ||
      !error.explicitRejected ||
      error.kind === 'TRANSIENT' ||
      error.errorCode !== 400 ||
      !/custom[_ ]emoji|tg-emoji/i.test(error.message)
    )
      throw error;

    await beforeFallback();
    ack = await send({
      ...body,
      caption_entities: body.caption_entities.filter(
        (entity) => entity.type !== 'custom_emoji',
      ),
    });
  }

  return {
    ack,
    needsEmojiRepair: expected.some(
      (requested) =>
        !ack.caption_entities?.some(
          (accepted) =>
            accepted.type === 'custom_emoji' &&
            accepted.custom_emoji_id === requested.custom_emoji_id &&
            accepted.offset === requested.offset &&
            accepted.length === requested.length,
        ),
    ),
  };
}

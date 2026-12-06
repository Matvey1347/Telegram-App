import type { TelegramPostMediaItem } from '@telegram-system/shared';
import { telegramBotMediaDelivery } from './telegram-managed-post-media-delivery';

export type TelegramBotDeliveryOperation = {
  method: string;
  body: Record<string, unknown>;
  expectedMessageCount: number;
  messageIds(result: unknown): string[];
};

export function buildManagedPostBotOperations(input: {
  richHtml?: string | null;
  mediaItems: TelegramPostMediaItem[];
  captionHtml: string;
  followupHtmlParts: string[];
  textHtmlParts: string[];
  inlineKeyboard: unknown;
  format: (html: string) => { text: string; entities: unknown[] };
}) {
  const operations: TelegramBotDeliveryOperation[] = [];
  const singleMessageId = (result: unknown) => [
    String((result as { message_id: number }).message_id),
  ];
  const textOperation = (html: string): TelegramBotDeliveryOperation => ({
    method: 'sendMessage',
    body: input.format(html),
    expectedMessageCount: 1,
    messageIds: singleMessageId,
  });
  let replyMarkupIncludedOnMedia = false;
  if (input.richHtml) {
    operations.push({
      method: 'sendRichMessage',
      body: { rich_message: { html: input.richHtml } },
      expectedMessageCount: 1,
      messageIds: singleMessageId,
    });
  } else if (input.mediaItems.length) {
    const delivery = telegramBotMediaDelivery(
      input.mediaItems,
      input.format(input.captionHtml),
      input.inlineKeyboard,
    );
    replyMarkupIncludedOnMedia = Boolean(
      input.inlineKeyboard && delivery.expectedMessageCount === 1,
    );
    operations.push({
      ...delivery,
      messageIds: (result) =>
        delivery.method === 'sendMediaGroup'
          ? (result as Array<{ message_id: number }>).map((message) =>
              String(message.message_id),
            )
          : singleMessageId(result),
    });
    operations.push(...input.followupHtmlParts.map(textOperation));
  } else operations.push(...input.textHtmlParts.map(textOperation));
  return { operations, replyMarkupIncludedOnMedia };
}

/** Send the keyboard with the final message whenever the Bot API supports it. */
export function includeReplyMarkupInBotDelivery(
  operations: TelegramBotDeliveryOperation[],
  replyMarkup: unknown,
): boolean {
  const last = operations.at(-1);
  if (
    !replyMarkup ||
    !last ||
    (last.method !== 'sendMessage' && last.method !== 'sendRichMessage')
  ) {
    return false;
  }
  last.body.reply_markup = replyMarkup;
  return true;
}

type TelegramBotDeliveryInput = {
  operations: TelegramBotDeliveryOperation[];
  journaledMessageIds: string[];
  call(method: string, body: Record<string, unknown>): Promise<unknown>;
  persist(messageIds: string[]): Promise<void>;
  executeOperation?(
    operation: TelegramBotDeliveryOperation,
    ordinal: number,
  ): Promise<string[]>;
  applyReplyMarkup?(lastMessageId: string): Promise<void>;
};

function isReplyMarkupAlreadyApplied(error: unknown) {
  return (
    error instanceof Error &&
    /message is not modified|reply markup.*not modified/i.test(error.message)
  );
}

/**
 * Delivers a deterministic Bot API message plan and journals each completed
 * operation before moving to the next external request. A retry skips the
 * durable prefix, so a failed follow-up or reply-markup edit cannot duplicate
 * messages that Telegram already accepted.
 */
export async function deliverTelegramManagedPostViaBot(
  input: TelegramBotDeliveryInput,
) {
  const messageIds = [...input.journaledMessageIds];
  let completedCount = 0;
  for (const [ordinal, operation] of input.operations.entries()) {
    const operationEnd = completedCount + operation.expectedMessageCount;
    if (messageIds.length >= operationEnd) {
      completedCount = operationEnd;
      continue;
    }
    if (messageIds.length !== completedCount) {
      throw new Error(
        'Telegram delivery journal is incomplete or inconsistent',
      );
    }
    const createdIds = input.executeOperation
      ? await input.executeOperation(operation, ordinal)
      : operation.messageIds(
          await input.call(operation.method, operation.body),
        );
    if (createdIds.length !== operation.expectedMessageCount) {
      throw new Error('Telegram returned an unexpected number of messages');
    }
    messageIds.push(...createdIds);
    await input.persist(messageIds);
    completedCount = operationEnd;
  }
  if (messageIds.length !== completedCount) {
    throw new Error('Telegram delivery journal does not match this post');
  }
  if (input.applyReplyMarkup && messageIds.length) {
    try {
      await input.applyReplyMarkup(messageIds.at(-1)!);
    } catch (error) {
      if (!isReplyMarkupAlreadyApplied(error)) throw error;
    }
  }
  return messageIds;
}

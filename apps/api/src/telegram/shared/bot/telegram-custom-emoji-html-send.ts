import { Logger } from '@nestjs/common';
import { TelegramBotApiError } from './telegram-bot-api.client';
import { telegramCustomEmojiHtmlFallback } from './telegram-bot-icon-source';

/** Retry only a confirmed custom-emoji rejection, retaining Unicode ALT and other HTML. */
export async function sendTelegramCustomEmojiHtml<TResult>(
  html: string,
  send: (text: string) => Promise<TResult>,
): Promise<TResult> {
  try {
    return await send(html);
  } catch (error) {
    const quoteFallback = html.replace(
      /<blockquote expandable>[\s\S]*?<\/blockquote>/g,
      (quote) => telegramCustomEmojiHtmlFallback(quote),
    );
    const customEmojiRejected = /custom[_ ]emoji|tg-emoji/i.test(
      error instanceof Error ? error.message : '',
    );
    const quoteRejected =
      !customEmojiRejected &&
      quoteFallback !== html &&
      /parse entities|entity|entities/i.test(
        error instanceof Error ? error.message : '',
      );
    const fallback = quoteRejected
      ? quoteFallback
      : telegramCustomEmojiHtmlFallback(html);
    // No retry for ambiguous outcomes, rate limits, or unrelated rejections.
    if (
      fallback === html ||
      !(error instanceof TelegramBotApiError) ||
      !error.explicitRejected ||
      error.errorCode !== 400 ||
      (!quoteRejected && !customEmojiRejected)
    )
      throw error;
    if (quoteFallback !== html)
      Logger.warn(
        'Telegram expandable quote custom emoji fallback',
        'TelegramCustomEmojiHtml',
      );
    return send(fallback);
  }
}

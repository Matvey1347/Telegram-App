import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { assertTelegramTransportEnabled } from '../core/telegram-transport-guard';
import { TelegramBotProfileApi } from './telegram-bot-profile-api';
import { TelegramBotWebhookApi } from './telegram-bot-webhook-api';
import { botSendRedirect, classifyBotSendFailure, keepHttpStatus } from './telegram-bot-send-failure';

import {
  TelegramBotApiError,
  type TelegramApiResponse,
  type TelegramBotApiErrorKind,
  type TelegramBotApiRejection,
  type TelegramBotCommand,
  type TelegramBotCommandScope,
  type TelegramChatMenuButton,
  type TelegramChatMenuButtonInfo,
} from './telegram-bot-api.types';

export { TelegramBotApiError } from './telegram-bot-api.types';
export type {
  TelegramBotApiErrorKind,
  TelegramBotApiRejection,
  TelegramBotCommand,
  TelegramBotCommandScope,
  TelegramChatMenuButton,
  TelegramChatMenuButtonInfo,
} from './telegram-bot-api.types';

/** Stops at the limit: a file without a declared length is never read whole first. */
async function readCapped(response: Response, maxBytes: number) {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (response.body ??
    []) as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > maxBytes)
      throw new BadRequestException('Telegram file exceeds the allowed size');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

@Injectable()
export class TelegramBotApiClient {
  private readonly profile = new TelegramBotProfileApi({
    call: (...args) => this.call(...args),
    callForm: (...args) => this.callForm(...args),
  });
  private readonly webhook = new TelegramBotWebhookApi({
    call: (...args) => this.call(...args),
  });

  async getMe(token: string) {
    return this.profile.getMe(token);
  }

  async getMyName(token: string) {
    return this.profile.getMyName(token);
  }

  async getChat(token: string, chatId: string) {
    return this.profile.getChat(token, chatId);
  }

  async setMyName(token: string, name: string) {
    return this.profile.setMyName(token, name);
  }

  async setMyDescription(token: string, description: string) {
    return this.profile.setMyDescription(token, description);
  }

  async getUserProfilePhotos(token: string, userId: string) {
    return this.profile.getUserProfilePhotos(token, userId);
  }

  async setMyProfilePhoto(token: string, jpeg: Buffer) {
    return this.profile.setMyProfilePhoto(token, jpeg);
  }

  async downloadUsernameProfilePhoto(username: string) {
    return this.profile.downloadUsernameProfilePhoto(username);
  }

  async getChatMember(token: string, chatId: string, userId: string) {
    return this.call<Record<string, unknown>>(token, 'getChatMember', {
      chat_id: chatId,
      user_id: userId,
    });
  }

  async createChatInviteLink(token: string, payload: Record<string, unknown>) {
    return this.call<{ invite_link: string }>(
      token,
      'createChatInviteLink',
      payload,
    );
  }

  async setWebhook(
    token: string,
    url: string,
    secretToken: string,
    allowedUpdates?: readonly string[],
  ) {
    return this.webhook.setWebhook(token, url, secretToken, allowedUpdates);
  }

  async deleteWebhook(token: string) {
    return this.webhook.deleteWebhook(token);
  }

  async setMyCommands(
    token: string,
    commands: TelegramBotCommand[],
    languageCode?: string,
    scope?: TelegramBotCommandScope,
  ) {
    return this.call<boolean>(token, 'setMyCommands', {
      commands,
      ...(languageCode ? { language_code: languageCode } : {}),
      ...(scope ? { scope } : {}),
    });
  }

  async deleteMyCommands(token: string, languageCode?: string) {
    return this.call<boolean>(token, 'deleteMyCommands', {
      ...(languageCode ? { language_code: languageCode } : {}),
    });
  }

  async setChatMenuButton(
    token: string,
    menuButton: TelegramChatMenuButton = { type: 'commands' },
    chatId?: string,
  ) {
    return this.call<boolean>(token, 'setChatMenuButton', {
      ...(chatId ? { chat_id: chatId } : {}),
      menu_button:
        menuButton.type === 'web_app'
          ? {
              type: 'web_app',
              text: menuButton.text,
              web_app: { url: menuButton.webAppUrl },
            }
          : menuButton,
    });
  }

  async getWebhookInfo(token: string) {
    return this.webhook.getWebhookInfo(token);
  }

  async getChatMenuButton(token: string, chatId?: string) {
    const result = await this.call<Record<string, unknown>>(
      token,
      'getChatMenuButton',
      chatId ? { chat_id: chatId } : {},
      'GET',
    );
    const webApp = result.web_app;
    return {
      type: typeof result.type === 'string' ? result.type : 'commands',
      text: typeof result.text === 'string' ? result.text : undefined,
      webAppUrl:
        webApp &&
        typeof webApp === 'object' &&
        typeof (webApp as { url?: unknown }).url === 'string'
          ? (webApp as { url: string }).url
          : undefined,
    } as TelegramChatMenuButtonInfo;
  }

  async getUpdates<TUpdate>(
    token: string,
    payload: Parameters<TelegramBotWebhookApi['getUpdates']>[1],
    cancellation?: AbortSignal,
  ) {
    return this.webhook.getUpdates<TUpdate>(token, payload, cancellation);
  }

  async sendMessage(
    token: string,
    payload: {
      chat_id: string;
      text: string;
      parse_mode?: string;
      reply_markup?: unknown;
      reply_parameters?: { message_id: number };
      link_preview_options?: unknown;
    },
  ) {
    return this.call<{ message_id: number; entities?: { type: string }[] }>(token, 'sendMessage', payload);
  }

  /** Bot API Rich Messages are deliberately isolated from the MTProto sender. */
  async sendRichMessage(
    token: string,
    payload: { chat_id: string; rich_message: unknown; reply_markup?: unknown },
  ) {
    return this.call<{ message_id: number }>(token, 'sendRichMessage', payload);
  }

  async sendChatAction(token: string, chatId: string, action = 'typing') {
    return this.call<boolean>(token, 'sendChatAction', {
      chat_id: chatId,
      action,
    });
  }

  async sendPhoto(
    token: string,
    payload: {
      chat_id: string;
      photo: string;
      caption?: string;
      parse_mode?: string;
      reply_markup?: unknown;
      link_preview_options?: unknown;
    },
  ) {
    return this.call<{ message_id: number }>(token, 'sendPhoto', payload);
  }

  /** Uploads the photo bytes themselves, for media Telegram cannot fetch by URL (the local stack's localhost storage). */
  async sendPhotoFile(
    token: string,
    fields: Record<string, unknown>,
    bytes: Buffer,
    filename = 'photo.jpg',
  ) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields))
      if (value !== undefined && value !== null)
        form.append(key, typeof value === 'string' ? value : JSON.stringify(value));
    form.append('photo', new Blob([new Uint8Array(bytes)]), filename);
    return this.callForm<{ message_id: number }>(token, 'sendPhoto', form);
  }

  async sendMediaGroup(
    token: string,
    payload: { chat_id: string; media: unknown[] },
  ) {
    return this.call<Array<{ message_id: number }>>(
      token,
      'sendMediaGroup',
      payload,
    );
  }

  async editMessageText(
    token: string,
    payload: {
      chat_id: string;
      message_id: number;
      text: string;
      parse_mode?: string;
      reply_markup?: unknown;
      link_preview_options?: unknown;
    },
  ) {
    return this.call<unknown>(token, 'editMessageText', payload);
  }

  async editRichMessage(
    token: string,
    payload: {
      chat_id: string;
      message_id: number;
      rich_message: unknown;
      reply_markup?: unknown;
    },
  ) {
    return this.call<unknown>(token, 'editMessageText', payload);
  }

  async editMessageCaption(
    token: string,
    payload: {
      chat_id: string;
      message_id: number;
      caption?: string;
      parse_mode?: string;
      reply_markup?: unknown;
    },
  ) {
    return this.call<unknown>(token, 'editMessageCaption', payload);
  }

  async editMessageMedia(
    token: string,
    payload: { chat_id: string; message_id: number; media: unknown },
  ) {
    return this.call<unknown>(token, 'editMessageMedia', payload);
  }

  async editMessageReplyMarkup(
    token: string,
    payload: { chat_id: string; message_id: number; reply_markup?: unknown },
  ) {
    return this.call<unknown>(token, 'editMessageReplyMarkup', payload);
  }

  async answerCallbackQuery(
    token: string,
    payload: { callback_query_id: string; text?: string },
  ) {
    return this.call<boolean>(token, 'answerCallbackQuery', payload);
  }

  async approveChatJoinRequest(
    token: string,
    payload: { chat_id: string; user_id: string },
  ) {
    return this.call<boolean>(token, 'approveChatJoinRequest', payload);
  }

  async declineChatJoinRequest(
    token: string,
    payload: { chat_id: string; user_id: string },
  ) {
    return this.call<boolean>(token, 'declineChatJoinRequest', payload);
  }

  async deleteMessage(
    token: string,
    payload: { chat_id: string; message_id: number },
  ) {
    return this.call<boolean>(token, 'deleteMessage', payload);
  }

  async getFile(token: string, fileId: string) {
    return this.call<{
      file_id: string;
      file_size?: number;
      file_path?: string;
    }>(token, 'getFile', { file_id: fileId });
  }

  async downloadFile(token: string, filePath: string, maxBytes: number) {
    assertTelegramTransportEnabled(undefined, { token, method: 'downloadFile' });
    const response = await fetch(
      `https://api.telegram.org/file/bot${token}/${filePath}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (!response.ok)
      throw new BadGatewayException('Telegram file download failed');
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > maxBytes)
      throw new BadRequestException('Telegram file exceeds the allowed size');
    return {
      bytes: await readCapped(response, maxBytes),
      contentType:
        response.headers.get('content-type') || 'application/octet-stream',
    };
  }

  async createInvoiceLink(
    token: string,
    payload: {
      title: string;
      description: string;
      payload: string;
      currency: 'XTR';
      prices: Array<{ label: string; amount: number }>;
      subscription_period: 2592000;
    },
  ) {
    return this.call<string>(token, 'createInvoiceLink', {
      ...payload,
      provider_token: '',
    });
  }

  async answerPreCheckoutQuery(
    token: string,
    payload: {
      pre_checkout_query_id: string;
      ok: boolean;
      error_message?: string;
    },
  ) {
    return this.call<boolean>(token, 'answerPreCheckoutQuery', payload);
  }

  async editUserStarSubscription(
    token: string,
    payload: {
      user_id: string;
      telegram_payment_charge_id: string;
      is_canceled: boolean;
    },
  ) {
    return this.call<boolean>(token, 'editUserStarSubscription', payload);
  }

  async call<TResult>(
    token: string,
    method: string,
    body: Record<string, unknown>,
    httpMethod: 'GET' | 'POST' = 'POST',
    cancellation?: AbortSignal,
  ): Promise<TResult> {
    assertTelegramTransportEnabled(undefined, { token, method, chatId: body.chat_id });
    const url = new URL(`https://api.telegram.org/bot${token}/${method}`);
    const timeout = AbortSignal.timeout(15_000);
    const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
    const init: RequestInit =
      httpMethod === 'GET'
        ? { signal }
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal,
          };
    if (httpMethod === 'GET') {
      for (const [key, value] of Object.entries(body)) {
        url.searchParams.set(key, String(value));
      }
    }
    const response = await fetch(url, { ...init, ...botSendRedirect(method) }).catch((error: unknown) => {
      throw classifyBotSendFailure(method, error);
    });
    const payload = (await response.json().catch(keepHttpStatus(response.status))) as TelegramApiResponse<TResult>;
    if (!response.ok || !payload.ok) {
      throw this.toError(payload.description, response.status, payload);
    }
    return payload.result as TResult;
  }

  private async callForm<TResult>(
    token: string,
    method: string,
    body: FormData,
  ) {
    assertTelegramTransportEnabled(undefined, { token, method, chatId: body.get('chat_id') });
    const response = await fetch(
      `https://api.telegram.org/bot${token}/${method}`,
      {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(20_000),
        ...botSendRedirect(method),
      },
    ).catch((error: unknown) => {
      throw classifyBotSendFailure(method, error);
    });
    const payload = (await response.json().catch(keepHttpStatus(response.status))) as TelegramApiResponse<TResult>;
    if (!response.ok || !payload.ok) {
      throw this.toError(payload.description, response.status, payload);
    }
    return payload.result as TResult;
  }

  private toError(
    description = 'Telegram Bot API request failed',
    status: number,
    payload: TelegramApiResponse<unknown>,
  ) {
    const errorCode = Number.isInteger(payload.error_code)
      ? payload.error_code
      : undefined;
    const retry = payload.parameters?.retry_after;
    const rejection: TelegramBotApiRejection = {
      explicitRejected:
        payload.ok === false && status >= 400 && status < 500 && errorCode === status,
      errorCode,
      retryAfterSeconds:
        typeof retry === 'number' && Number.isFinite(retry) && retry >= 0
          ? retry
          : undefined,
    };
    if (status >= 500)
      return new TelegramBotApiError(description, 'TRANSIENT', rejection);
    const lower = description.toLowerCase();
    if (
      lower.includes('bot was blocked') ||
      lower.includes('forbidden') ||
      lower.includes('chat not found') ||
      lower.includes('user is deactivated')
    ) {
      return new TelegramBotApiError(description, 'BLOCKED', rejection);
    }
    if (
      errorCode === 429 ||
      lower.includes('too many requests')
    ) {
      return new TelegramBotApiError(description, 'TRANSIENT', rejection);
    }
    if (lower.includes('invalid') || lower.includes('unauthorized')) {
      return new TelegramBotApiError(description, 'PERMANENT', rejection);
    }
    return new TelegramBotApiError(description, 'PERMANENT', rejection);
  }
}

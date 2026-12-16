export type TelegramBotApiErrorKind = 'TRANSIENT' | 'PERMANENT' | 'BLOCKED';

export type TelegramBotApiRejection = {
  explicitRejected: boolean;
  errorCode?: number;
  retryAfterSeconds?: number;
};

export class TelegramBotApiError extends Error {
  readonly explicitRejected: boolean;
  get confirmedRejection() {
    return this.explicitRejected;
  }
  readonly errorCode?: number;
  readonly retryAfterSeconds?: number;
  constructor(
    message: string,
    readonly kind: TelegramBotApiErrorKind,
    rejection: TelegramBotApiRejection = { explicitRejected: false },
  ) {
    super(message);
    this.explicitRejected = rejection.explicitRejected;
    this.errorCode = rejection.errorCode;
    this.retryAfterSeconds = rejection.retryAfterSeconds;
  }
}

export type TelegramApiResponse<TResult> = {
  ok?: boolean;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
  result?: TResult;
};

export type TelegramBotCommand = {
  command: string;
  description: string;
};

export type TelegramBotCommandScope =
  | { type: 'default' }
  | { type: 'all_private_chats' };

export type TelegramChatMenuButton =
  | { type: 'default' }
  | { type: 'commands' }
  | { type: 'web_app'; text: string; webAppUrl: string };

export type TelegramChatMenuButtonInfo =
  | { type: 'commands' }
  | { type: 'web_app'; text?: string; webAppUrl?: string }
  | { type: string; [key: string]: unknown };

export function getTelegramProfileImageUrl(profileHtml: string) {
  const match =
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(
      profileHtml,
    ) ??
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(
      profileHtml,
    );
  if (!match?.[1]) return null;

  try {
    const imageUrl = new URL(match[1].replace(/&amp;/g, '&'));
    const isTelegramImageHost =
      imageUrl.protocol === 'https:' &&
      (imageUrl.hostname === 'telegram.org' ||
        imageUrl.hostname.endsWith('.telegram.org'));
    return isTelegramImageHost ? imageUrl.toString() : null;
  } catch {
    return null;
  }
}

import { assertTelegramTransportEnabled } from '../core/telegram-transport-guard';
import { getTelegramProfileImageUrl } from './telegram-bot-api.types';

type ProfileTransport = {
  call<T>(
    token: string,
    method: string,
    body: Record<string, unknown>,
    httpMethod?: 'GET' | 'POST',
  ): Promise<T>;
  callForm<T>(token: string, method: string, body: FormData): Promise<T>;
};

export class TelegramBotProfileApi {
  constructor(private readonly transport: ProfileTransport) {}

  async getMe(token: string) {
    return this.transport.call<{
      id: number;
      username?: string;
      first_name?: string;
      last_name?: string;
    }>(token, 'getMe', {}, 'GET');
  }

  async getMyName(token: string) {
    return this.transport.call<{ name?: string }>(
      token,
      'getMyName',
      {},
      'GET',
    );
  }

  async getChat(token: string, chatId: string) {
    return this.transport.call<{ photo?: { small_file_id?: string } }>(
      token,
      'getChat',
      { chat_id: chatId },
    );
  }

  async setMyName(token: string, name: string) {
    return this.transport.call<boolean>(token, 'setMyName', { name });
  }

  async setMyDescription(token: string, description: string) {
    return this.transport.call<boolean>(token, 'setMyDescription', {
      description,
    });
  }

  async getUserProfilePhotos(token: string, userId: string) {
    return this.transport.call<{
      total_count?: number;
      photos?: Array<
        Array<{ file_id: string; width?: number; height?: number }>
      >;
    }>(
      token,
      'getUserProfilePhotos',
      { user_id: userId, offset: 0, limit: 1 },
      'GET',
    );
  }

  async setMyProfilePhoto(token: string, jpeg: Buffer) {
    const form = new FormData();
    form.append(
      'photo',
      JSON.stringify({ type: 'static', photo: 'attach://profile_photo' }),
    );
    form.append(
      'profile_photo',
      new Blob([Uint8Array.from(jpeg)], { type: 'image/jpeg' }),
      'profile-photo.jpg',
    );
    return this.transport.callForm<boolean>(token, 'setMyProfilePhoto', form);
  }

  /**
   * Bot API does not consistently return a bot's own BotFather profile photo.
   * Read the current public Telegram profile preview as a bounded dashboard
   * fallback; updates remain owned by BotFather/Telegram.
   */
  async downloadUsernameProfilePhoto(username: string) {
    assertTelegramTransportEnabled();
    const normalizedUsername = username.replace(/^@/, '').trim();
    if (!/^[a-zA-Z0-9_]{5,32}$/.test(normalizedUsername)) return null;
    const profileResponse = await fetch(
      `https://t.me/${encodeURIComponent(normalizedUsername)}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (!profileResponse.ok) return null;

    const imageUrl = getTelegramProfileImageUrl(await profileResponse.text());
    if (!imageUrl) return null;

    const response = await fetch(imageUrl, {
      signal: AbortSignal.timeout(15_000),
    });
    if (
      !response.ok ||
      !response.headers.get('content-type')?.startsWith('image/')
    ) {
      return null;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 5 * 1024 * 1024) return null;
    return {
      bytes,
      contentType: response.headers.get('content-type') || 'image/jpeg',
    };
  }
}

import { Injectable } from '@nestjs/common';
import { TelegramMtprotoClient } from '../mtproto/telegram-mtproto.client';
import { withTelegramReadDeadline } from '../mtproto/telegram-publication-deadline';

@Injectable()
export class ChannelAvatarPhotoService {
  constructor(private readonly mtproto: TelegramMtprotoClient) {}

  async download(
    credentials: { apiId: string; apiHash: string; session: string },
    channel: {
      username: string | null;
      telegramChatId: string | null;
      telegramAccessHash: string | null;
      inviteLink: string | null;
    },
  ) {
    return withTelegramReadDeadline({
      timeoutMs: 60_000,
      label: 'Avatar read',
      create: (signal) => this.mtproto.createClient(credentials, signal),
      close: (client) => this.mtproto.closeClient(client),
      run: async (client) => {
        const resolved = await this.mtproto.withTimeout(
          this.mtproto.resolveStoredChannel(client, channel),
          45_000,
          'Avatar channel lookup',
        );
        const photo = await this.mtproto.withTimeout(
          client.downloadProfilePhoto(resolved.entity, { isBig: true }),
          15_000,
          'Avatar download',
        );
        return Buffer.isBuffer(photo) && photo.length ? photo : null;
      },
    });
  }
}

import { Injectable } from '@nestjs/common';
import { Api } from 'telegram';
import { telegramAvatarDataUrl } from './telegram-crm-profile-photos';
import {
  closeTelegramMtprotoSession,
  createTelegramMtprotoSession,
  type TelegramMtprotoSessionCredentials,
} from './telegram-mtproto-session.factory';

/** Read an invite without importing it. Keep capacity occupied until the SDK call settles. */
@Injectable()
export class TelegramInvitePreviewAdapter {
  private active = 0;
  private started: number[] = [];

  async read(credentials: TelegramMtprotoSessionCredentials, hash: string) {
    const now = Date.now();
    this.started = this.started.filter((at) => at > now - 60_000);
    if (
      this.active >= 2 ||
      this.started.length >= 20 ||
      !/^[\w-]{8,64}$/.test(hash)
    )
      return null;
    this.started.push(now);
    this.active++;
    const operation = this.load(credentials, hash).finally(() => {
      this.active--;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 5000);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async load(
    credentials: TelegramMtprotoSessionCredentials,
    hash: string,
  ) {
    const client = await createTelegramMtprotoSession(
      credentials,
      AbortSignal.timeout(5000),
      true,
    );
    try {
      const invite = await client.invoke(
        new Api.messages.CheckChatInvite({ hash }),
      );
      if (
        invite instanceof Api.ChatInviteAlready &&
        invite.chat instanceof Api.Channel &&
        invite.chat.broadcast
      ) {
        const channel = invite.chat;
        if (!channel.title.trim()) return null;
        let photoUrl: string | null = null;
        if (channel.photo instanceof Api.ChatPhoto) {
          try {
            const bytes = await client.downloadProfilePhoto(channel, {
              isBig: false,
            });
            if (Buffer.isBuffer(bytes))
              photoUrl = (await telegramAvatarDataUrl(bytes)) ?? null;
          } catch {
            /* Continue with the available details. */
          }
        }
        return {
          title: channel.title.trim().slice(0, 160),
          photoUrl,
          subscribers: channel.participantsCount ?? null,
        };
      }
      if (
        !(invite instanceof Api.ChatInvite) ||
        !invite.broadcast ||
        !invite.title.trim()
      )
        return null;
      let photoUrl: string | null = null;
      if (invite.photo instanceof Api.Photo) {
        try {
          const bytes = await client.downloadMedia(
            new Api.MessageMediaPhoto({ photo: invite.photo }),
            { thumb: 0 },
          );
          if (Buffer.isBuffer(bytes))
            photoUrl = (await telegramAvatarDataUrl(bytes)) ?? null;
        } catch {
          /* The title is still useful if the photo cannot be read. */
        }
      }
      return {
        title: invite.title.trim().slice(0, 160),
        photoUrl,
        subscribers: invite.participantsCount ?? null,
      };
    } finally {
      await closeTelegramMtprotoSession(client);
    }
  }
}

import { Api } from 'telegram';
import {
  createTelegramMtprotoSession,
  closeTelegramMtprotoSession,
} from '../mtproto/telegram-mtproto-session.factory';
import { withSharedTelegramReadDeadline } from '../mtproto/telegram-shared-read-deadline';
import { telegramAvatarDataUrl } from '../mtproto/telegram-crm-profile-photos';
import type { TelegramInvitePage } from './telegram-invite-page.service';

type Credentials = { apiId: string; apiHash: string; session: string };

export class TelegramInvitePreviewService {
  constructor(
    private readonly credentials: (
      workspaceId?: string,
    ) => Promise<Credentials | null>,
  ) {}

  async read(
    lead: string,
    workspaceId?: string,
  ): Promise<TelegramInvitePage | null> {
    if (!/^\+[\w-]{8,64}$/.test(lead)) return null;
    try {
      const credentials = await this.credentials(workspaceId);
      if (!credentials) return null;
      return await withSharedTelegramReadDeadline({
        key: credentials.session,
        timeoutMs: 10_000,
        waitMs: 5_000,
        label: 'invite preview',
        create: (signal) => createTelegramMtprotoSession(credentials, signal),
        close: closeTelegramMtprotoSession,
        run: async (client) => {
          const invite = await client.invoke(
            new Api.messages.CheckChatInvite({ hash: lead.slice(1) }),
          );
          if (
            invite instanceof Api.ChatInviteAlready ||
            invite instanceof Api.ChatInvitePeek
          ) {
            const chat = invite.chat;
            if (!(chat instanceof Api.Channel) && !(chat instanceof Api.Chat))
              return null;
            let photoUrl: string | null = null;
            if (!(chat.photo instanceof Api.ChatPhotoEmpty)) {
              const bytes = await client
                .downloadProfilePhoto(chat, { isBig: false })
                .catch(() => undefined);
              if (Buffer.isBuffer(bytes))
                photoUrl = (await telegramAvatarDataUrl(bytes)) ?? null;
            }
            return {
              title: chat.title,
              photoUrl,
              subscribers: chat.participantsCount ?? null,
            };
          }
          if (!(invite instanceof Api.ChatInvite)) return null;
          let photoUrl: string | null = null;
          const thumb =
            invite.photo instanceof Api.Photo
              ? invite.photo.sizes.find(
                  (size) =>
                    size instanceof Api.PhotoSize && size.size <= 256 * 1024,
                )
              : undefined;
          if (thumb) {
            const bytes = await client
              .downloadMedia(
                new Api.MessageMediaPhoto({ photo: invite.photo }),
                { thumb },
              )
              .catch(() => undefined);
            if (Buffer.isBuffer(bytes))
              photoUrl = (await telegramAvatarDataUrl(bytes)) ?? null;
          }
          return {
            title: invite.title,
            photoUrl,
            subscribers: invite.participantsCount,
          };
        },
      });
    } catch {
      return null;
    }
  }
}

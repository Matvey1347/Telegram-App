import { Api } from 'telegram';
import {
  createTelegramMtprotoSession,
  closeTelegramMtprotoSession,
} from '../mtproto/telegram-mtproto-session.factory';
import { withSharedTelegramReadDeadline } from '../mtproto/telegram-shared-read-deadline';
import { telegramAvatarDataUrl } from '../mtproto/telegram-crm-profile-photos';
import { TelegramSessionCloseError } from '../mtproto/telegram-mtproto-session-pool';
import { TelegramInvitePreviewLease } from './telegram-invite-preview-lease';
import type { TelegramInvitePage } from './telegram-invite-page.service';

type Credentials = { apiId: string; apiHash: string; session: string };

export class TelegramInvitePreviewService {
  constructor(
    private readonly credentials: (
      workspaceId?: string,
    ) => Promise<Credentials | null>,
    private readonly leases: TelegramInvitePreviewLease,
    private readonly accountId: string,
  ) {}

  async read(
    lead: string,
    workspaceId?: string,
  ): Promise<TelegramInvitePage | null> {
    if (!/^\+[\w-]{8,64}$/.test(lead)) return null;
    try {
      const credentials = await this.credentials(workspaceId);
      if (!credentials) return null;
      const lease = await this.leases.acquire(this.accountId, 5_000);
      if (!lease) return null;
      let started = false;
      let removeLost = () => {};
      const close = async (
        client: Awaited<ReturnType<typeof createTelegramMtprotoSession>>,
      ) => {
        await closeTelegramMtprotoSession(client);
        removeLost();
        await lease.release();
      };
      try {
        return await withSharedTelegramReadDeadline({
          key: credentials.session,
          timeoutMs: 10_000,
          waitMs: 0,
          label: 'invite preview',
          create: async (signal) => {
            started = true;
            try {
              const client = await createTelegramMtprotoSession(
                credentials,
                AbortSignal.any([signal, lease.signal]),
                true,
                undefined,
                'invite-preview',
              );
              const onLost = () => {
                void close(client).catch(() => undefined);
              };
              lease.signal.addEventListener('abort', onLost, { once: true });
              removeLost = () =>
                lease.signal.removeEventListener('abort', onLost);
              if (lease.signal.aborted) onLost();
              return client;
            } catch (error) {
              if (!(error instanceof TelegramSessionCloseError))
                await lease.release();
              throw error;
            }
          },
          close,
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
      } finally {
        if (!started) await lease.release();
      }
    } catch {
      return null;
    }
  }
}

import { Api } from 'telegram';
import { FloodWaitError } from 'telegram/errors';
import { Logger } from '@nestjs/common';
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

function safePhotoThumb(photo: Api.TypePhoto) {
  if (!(photo instanceof Api.Photo)) return undefined;
  const maxBytes = 256 * 1024;
  const selected =
    photo.sizes.find(
      (size) =>
        (size instanceof Api.PhotoSize &&
          size.size > 0 &&
          size.size <= maxBytes) ||
        (size instanceof Api.PhotoCachedSize &&
          size.bytes.length > 0 &&
          size.bytes.length <= maxBytes) ||
        (size instanceof Api.PhotoSizeProgressive &&
          size.sizes.length > 0 &&
          size.sizes.every((value) => value > 0 && value <= maxBytes)),
    ) ??
    photo.sizes.find(
      (size) =>
        size instanceof Api.PhotoStrippedSize &&
        size.bytes.length > 0 &&
        size.bytes.length <= maxBytes,
    );
  // GramJS accepts a PhotoSize object, but not a PhotoSizeProgressive object.
  return selected instanceof Api.PhotoSizeProgressive
    ? new Api.PhotoSize({
        type: selected.type,
        w: selected.w,
        h: selected.h,
        size: selected.sizes.reduce((max, value) => Math.max(max, value), 0),
      })
    : selected;
}

const logger = new Logger('TelegramInvitePreview');
const safeErrorCodes = new Set([
  'AUTH_KEY_UNREGISTERED',
  'AUTH_KEY_DUPLICATED',
  'SESSION_REVOKED',
  'SESSION_EXPIRED',
  'USER_DEACTIVATED',
  'USER_DEACTIVATED_BAN',
  'INVITE_HASH_EXPIRED',
  'INVITE_HASH_INVALID',
  'CHANNEL_PRIVATE',
  'API_ID_INVALID',
  'AUTH_KEY_INVALID',
  'FLOOD_WAIT',
]);

export class TelegramInviteExpiredError extends Error {
  constructor() {
    super('Invite expired');
    this.name = 'TelegramInviteExpiredError';
  }
}

class InviteFloodWait extends Error {
  constructor(readonly seconds: number) {
    super('Telegram flood wait');
  }
}

export class TelegramInvitePreviewService {
  private checkingIdentity = false;
  private identityWaitUntil = 0;
  constructor(
    private readonly credentials: (
      workspaceId?: string,
    ) => Promise<Credentials | null>,
    private readonly leases: TelegramInvitePreviewLease,
    private readonly accountId: string,
  ) {}

  async identify(
    lead: string,
    workspaceId?: string,
  ): Promise<
    | { state: 'known'; channelId: string }
    | { state: 'unknown' }
    | { state: 'flood'; retryAfterSeconds: number }
  > {
    const remaining = this.identityWaitUntil - Date.now();
    if (this.checkingIdentity || remaining > 0)
      return {
        state: 'flood',
        retryAfterSeconds: Math.max(1, Math.ceil(remaining / 1000)),
      };
    this.checkingIdentity = true;
    try {
      const page = await this.read(lead, workspaceId, false, true);
      return page?.telegramChatId
        ? { state: 'known', channelId: page.telegramChatId }
        : { state: 'unknown' };
    } catch (error) {
      if (error instanceof InviteFloodWait) {
        this.identityWaitUntil = Date.now() + error.seconds * 1000;
        return { state: 'flood', retryAfterSeconds: error.seconds };
      }
      throw error;
    } finally {
      this.checkingIdentity = false;
      this.identityWaitUntil = Math.max(
        this.identityWaitUntil,
        Date.now() + 1000,
      );
    }
  }

  async read(
    lead: string,
    workspaceId?: string,
    signalExpired = false,
    identityOnly = false,
  ): Promise<(TelegramInvitePage & { telegramChatId?: string }) | null> {
    if (
      !/^\+[\w-]{8,64}$/.test(lead) &&
      !(identityOnly && /^[a-z][a-z\d_]{3,31}$/i.test(lead))
    )
      return null;
    let stage = 'credentials';
    try {
      const credentials = await this.credentials(workspaceId);
      if (!credentials) {
        logger.warn('Preview unavailable: credentials');
        return null;
      }
      stage = 'lease';
      const lease = await this.leases.acquire(this.accountId, 5_000);
      if (!lease) {
        logger.warn('Preview unavailable: lease');
        return null;
      }
      stage = 'transport';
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
            stage = 'telegram';
            if (identityOnly) client.floodSleepThreshold = 0;
            if (identityOnly && !lead.startsWith('+')) {
              const chat = await client.getEntity(lead);
              return chat instanceof Api.Channel && !chat.megagroup
                ? {
                    title: chat.title,
                    photoUrl: null,
                    subscribers: null,
                    telegramChatId: chat.id.toString(),
                  }
                : null;
            }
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
              if (identityOnly)
                return chat instanceof Api.Channel
                  ? {
                      title: chat.title,
                      photoUrl: null,
                      subscribers: null,
                      telegramChatId: chat.id.toString(),
                    }
                  : null;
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
            if (identityOnly) return null;
            let photoUrl: string | null = null;
            const thumb = safePhotoThumb(invite.photo);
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
    } catch (error) {
      if (identityOnly && typeof error === 'object' && error !== null) {
        const detail = error as { errorMessage?: unknown; seconds?: unknown };
        if (
          error instanceof FloodWaitError ||
          (typeof detail.errorMessage === 'string' &&
            /^FLOOD_WAIT(?:_\d+)?$/.test(detail.errorMessage))
        ) {
          const parsed = Number(
            detail.seconds ??
              (typeof detail.errorMessage === 'string'
                ? detail.errorMessage.split('_')[2]
                : undefined),
          );
          throw new InviteFloodWait(
            Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : 60,
          );
        }
      }
      const value =
        typeof error === 'object' && error !== null
          ? (error as Record<string, unknown>).errorMessage
          : undefined;
      const code =
        typeof value === 'string' && safeErrorCodes.has(value)
          ? value
          : 'UNKNOWN';
      logger.warn(`Preview failed: stage=${stage} code=${code}`);
      if (signalExpired && code === 'INVITE_HASH_EXPIRED')
        throw new TelegramInviteExpiredError();
      return null;
    }
  }
}

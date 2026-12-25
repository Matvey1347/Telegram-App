import { Injectable } from '@nestjs/common';
import { Api, type TelegramClient } from 'telegram';
import { telegramAvatarDataUrl } from '../mtproto/telegram-crm-profile-photos';
import { TelegramMtprotoClient } from '../mtproto/telegram-mtproto.client';
import { withTelegramReadDeadline } from '../mtproto/telegram-publication-deadline';
import { getTelegramFloodWaitSeconds } from '../mtproto/telegram-session-errors';

/** The deadline aborts the session publications share: every call ends long before it. */
const DEADLINE_MS = 30_000;
const CALL_MS = 7_000;

export type TelegramChannelReference =
  | { inviteHash: string }
  | { username: string };

export type TelegramChannelPreviewProblem =
  | 'EXPIRED'
  | 'NOT_FOUND'
  | 'LIMITED'
  | 'UNAVAILABLE';

export type TelegramChannelPreview =
  | {
      title: string;
      photoUrl: string | null;
      /** Telegram names the chat of a private channel only to its members. */
      telegramChatId: string | null;
      /** This account may make invite links there. */
      admin: boolean;
    }
  | { problem: TelegramChannelPreviewProblem };

function problemOf(error: unknown): TelegramChannelPreviewProblem {
  if (getTelegramFloodWaitSeconds(error) !== null) return 'LIMITED';
  const failure = error as { errorMessage?: unknown; message?: unknown };
  const text = [failure?.errorMessage, failure?.message].join(' ');
  if (text.includes('INVITE_HASH_EXPIRED')) return 'EXPIRED';
  return /INVITE_HASH_(?:INVALID|EMPTY)|USERNAME_(?:INVALID|NOT_OCCUPIED)/.test(
    text,
  )
    ? 'NOT_FOUND'
    : 'UNAVAILABLE';
}

/** Name, avatar and our rights in a channel by its link. Never joins and sends no join request. */
@Injectable()
export class TelegramInvitePreviewService {
  constructor(private readonly mtproto: TelegramMtprotoClient) {}

  async read(
    credentials: { apiId: string; apiHash: string; session: string },
    reference: TelegramChannelReference,
    withPhoto = true,
  ): Promise<TelegramChannelPreview> {
    try {
      return await withTelegramReadDeadline({
        timeoutMs: DEADLINE_MS,
        label: 'Telegram channel preview',
        create: (signal) => this.mtproto.createClient(credentials, signal),
        close: (client) => this.mtproto.closeClient(client),
        run: (client) => this.preview(client, reference, withPhoto),
      });
    } catch (error) {
      // The error may quote the request, and the request holds the invite: only its kind leaves.
      return { problem: problemOf(error) };
    }
  }

  private async preview(
    client: TelegramClient,
    reference: TelegramChannelReference,
    withPhoto: boolean,
  ): Promise<TelegramChannelPreview> {
    const call = <T>(operation: Promise<T>) =>
      this.mtproto.withTimeout(operation, CALL_MS, 'Telegram channel preview');
    const photo = async (download: () => Promise<unknown>) => {
      if (!withPhoto) return null;
      // A channel without a readable photo is still a channel.
      const bytes = await call(download()).catch(() => undefined);
      return Buffer.isBuffer(bytes)
        ? ((await telegramAvatarDataUrl(bytes)) ?? null)
        : null;
    };
    let chat: Api.TypeChat | undefined;
    let member = true;
    if ('inviteHash' in reference) {
      const invite = await call(
        client.invoke(
          new Api.messages.CheckChatInvite({ hash: reference.inviteHash }),
        ),
      );
      if (invite instanceof Api.ChatInvite) {
        const picture = invite.photo;
        return {
          title: invite.title,
          photoUrl:
            picture instanceof Api.Photo
              ? await photo(() =>
                  client.downloadMedia(picture as never, {
                    thumb: smallSize(picture),
                  }),
                )
              : null,
          telegramChatId: null,
          admin: false,
        };
      }
      member = invite instanceof Api.ChatInviteAlready;
      chat = invite.chat;
    } else {
      const found = await call(
        client.invoke(
          new Api.contacts.ResolveUsername({ username: reference.username }),
        ),
      );
      chat = found.chats[0];
    }
    if (!(chat instanceof Api.Channel || chat instanceof Api.Chat))
      return { problem: 'NOT_FOUND' };
    const entity = chat;
    return {
      title: entity.title,
      photoUrl:
        entity.photo instanceof Api.ChatPhoto
          ? await photo(() =>
              client.downloadProfilePhoto(entity, { isBig: false }),
            )
          : null,
      telegramChatId: String(entity.id),
      admin:
        member && Boolean(entity.creator || entity.adminRights?.inviteUsers),
    };
  }
}

/** A list avatar needs no more than the 320 px copy. */
const smallSize = (photo: Api.Photo) =>
  photo.sizes.find(
    (size): size is Api.PhotoSize =>
      size instanceof Api.PhotoSize && ['a', 's', 'm'].includes(size.type),
  );

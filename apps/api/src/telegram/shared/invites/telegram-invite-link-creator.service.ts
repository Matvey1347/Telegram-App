import { BadRequestException, Injectable } from '@nestjs/common';
import { Api } from 'telegram';
import { returnBigInt } from 'telegram/Helpers';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { normalizeTelegramUsername } from '@api/telegram/shared/imports/telegram-import.helpers';
import { waitTelegramOperationWithTimeout } from '@api/telegram/shared/mtproto/telegram-publication-deadline';
import { borrowTelegramMtprotoForRequest } from '@api/telegram/shared/mtproto/telegram-mtproto-request-once';
import {
  TelegramMtprotoClient,
  type StoredTelegramChannelReference,
  type TelegramInviteLinksResult,
} from '@api/telegram/shared/mtproto/telegram-mtproto.client';

const INVITE_RESPONSE_WAIT_MS = 20_000;
const INVITE_LATE_ACK_WAIT_MS = 60_000;

export class InviteCreationAccessLost extends BadRequestException {
  constructor() {
    super('The selected Telegram account no longer has permission to create invite links.');
  }
}

@Injectable()
export class TelegramInviteLinkCreatorService {
  constructor(private readonly mtproto: TelegramMtprotoClient) {}

  async create(params: {
    apiId: string;
    apiHash: string;
    session: string;
    channel: StoredTelegramChannelReference;
    title: string;
    requestNeeded: boolean;
    expiresAt?: Date;
    usageLimit?: number;
    monthlyFeeStars?: number;
    /** Durable callers bind exact remote identities and persist before invoking. */
    durable?: {
      telegramChatId: string;
      telegramUserId: string;
      beforeExport: () => Promise<void>;
      signal: AbortSignal;
      onExported: (link: TelegramInviteLinksResult['links'][number]) => Promise<void>;
    };
  }): Promise<TelegramInviteLinksResult['links'][number]> {
    params.durable?.signal.throwIfAborted();
    const client = params.durable
      ? await borrowTelegramMtprotoForRequest((signal) =>
          this.mtproto.createClient(params, signal),
        )
      : await this.mtproto.createClient(params);
    let collectLateAck = false;
    const stopPreparation = () => {
      void this.mtproto.closeClient(client).catch(() => undefined);
    };
    params.durable?.signal.addEventListener('abort', stopPreparation, {
      once: true,
    });
    try {
      params.durable?.signal.throwIfAborted();
      const resolved = await this.mtproto.resolveStoredChannel(
        client,
        params.channel,
        false,
        false,
        !params.durable,
      );
      if (!resolved.channel.isCreator && !resolved.channel.adminRights?.inviteUsers) {
        throw new InviteCreationAccessLost();
      }
      if (params.durable) {
        params.durable.signal.throwIfAborted();
        const me = await client.getMe();
        if (
          normalizeTelegramChannelId(String(resolved.entity.id)) !==
            normalizeTelegramChannelId(params.durable.telegramChatId) ||
          String(me.id) !== params.durable.telegramUserId
        ) throw new InviteCreationAccessLost();
      }
      const subscriptionPricing = params.monthlyFeeStars
        ? new Api.StarsSubscriptionPricing({
            period: 30 * 24 * 60 * 60,
            amount: returnBigInt(params.monthlyFeeStars),
          })
        : undefined;
      // Persist exact effect admission before invoking Telegram. A failed/uncertain
      // database response never authorizes an external call.
      params.durable?.signal.throwIfAborted();
      const request = new Api.messages.ExportChatInvite({
          peer: resolved.peer,
          title: params.title,
          requestNeeded: params.requestNeeded,
          expireDate: params.expiresAt
            ? Math.floor(params.expiresAt.getTime() / 1000)
            : undefined,
          usageLimit: params.usageLimit,
          subscriptionPricing,
      });
      const sender = params.durable ? client._sender : undefined;
      if (params.durable && !sender?.isConnected()) {
        throw new InviteCreationAccessLost();
      }
      await params.durable?.beforeExport();
      params.durable?.signal.throwIfAborted();
      params.durable?.signal.removeEventListener('abort', stopPreparation);
      // GramJS invoke retries internal server errors. ExportChatInvite has no
      // random_id, so a durable stage submits one request to the active sender.
      const responsePromise = sender ? sender.send(request) : client.invoke(request);
      if (!responsePromise) throw new Error('Telegram invite transport was unavailable');
      // The durable response continuation retains a positive ACK even when
      // the caller's waiting deadline elapsed; it can never begin another RPC.
      const accepted = responsePromise.then(async (response) => {
        const invite = this.mtproto.unwrapExportedChatInvite(response);
        const url = String(invite?.link || '').trim();
        const creatorTelegramUserId = this.mtproto
          .toBigInt(invite?.adminId)
          ?.toString();
        if (!invite || !url || !creatorTelegramUserId) {
          throw new BadRequestException(
            'Telegram did not return the created invite link.',
          );
        }
        const users = Array.isArray((response as { users?: unknown[] })?.users)
          ? (response as { users: unknown[] }).users
          : [];
        const creator = users.find(
          (user): user is Api.User =>
            user instanceof Api.User && String(user.id) === creatorTelegramUserId,
        );
        const link: TelegramInviteLinksResult['links'][number] = {
          url,
          title:
            typeof invite.title === 'string' && invite.title.trim()
              ? invite.title
              : params.title,
          telegramCreatorUserId: creatorTelegramUserId,
          creatorUsername: creator
            ? normalizeTelegramUsername(creator.username)
            : null,
          creatorFirstName: creator?.firstName || null,
          creatorLastName: creator?.lastName || null,
          // A presentation read must not delay a durable ACK or turn it into
          // uncertainty on a subsequent network failure.
          creatorPhotoUrl: null,
          createdAt: this.mtproto.toTelegramDate(invite.date),
          startDate: this.mtproto.toTelegramDate(invite.startDate),
          expireDate: this.mtproto.toTelegramDate(invite.expireDate),
          usageLimit: this.mtproto.toFiniteNumber(invite.usageLimit),
          usage: this.mtproto.toFiniteNumber(invite.usage) ?? 0,
          requested: this.mtproto.toFiniteNumber(invite.requested) ?? 0,
          requestNeeded: Boolean(invite.requestNeeded),
          permanent: Boolean(invite.permanent),
          revoked: Boolean(invite.revoked),
        };
        if (params.durable) await params.durable.onExported(link);
        else if (creator) {
          link.creatorPhotoUrl = await this.mtproto.getInviteAdminPhotoUrl(client, creator);
        }
        return link;
      });
      try {
        return await this.mtproto.withTimeout(
          accepted,
          INVITE_RESPONSE_WAIT_MS,
          'Telegram invite-link creation',
        );
      } catch (error) {
        if (params.durable) {
          collectLateAck = true;
          // Retain this borrower while Telegram can still return evidence for
          // the already-started export. The worker can process other stages.
          void waitTelegramOperationWithTimeout(
            accepted,
            INVITE_LATE_ACK_WAIT_MS,
            'Telegram invite acknowledgement',
          ).finally(() => this.mtproto.closeClient(client)).catch(() => undefined);
        }
        throw this.inviteError(error);
      }
    } finally {
      params.durable?.signal.removeEventListener('abort', stopPreparation);
      if (!collectLateAck) await this.mtproto.closeClient(client);
    }
  }

  private inviteError(error: unknown) {
    if (error instanceof BadRequestException) return error;
    return new BadRequestException(
      'Telegram could not create the invite link. Check the account permissions.',
    );
  }
}

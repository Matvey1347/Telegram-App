import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Api } from 'telegram';
import { canonicalTelegramInviteLink } from '@api/telegram/shared/imports/telegram-import.helpers';
import type { TelegramMtprotoChannelMetadata } from './telegram-mtproto-channel-metadata';
import type { TelegramMtprotoClient } from './telegram-mtproto.client';
import {
  borrowTelegramMtprotoForRequest,
  sendResolvedTelegramRequestOnce,
} from './telegram-mtproto-request-once';
import { isRevokedTelegramSessionError } from './telegram-session-errors';

type InviteDependencies = {
  createClient: TelegramMtprotoClient['createClient'];
  closeClient: TelegramMtprotoClient['closeClient'];
  describeEntity: TelegramMtprotoChannelMetadata['describeEntity'];
  withTimeout: TelegramMtprotoClient['withTimeout'];
  telegramResolveTimeoutMs: number;
};

type InviteRequest = {
  apiId: string;
  apiHash: string;
  session: string;
  expectedTelegramUserId: string;
  inviteHash: string;
  readOnly?: boolean;
};

export type UnconfirmedInviteJoinOutcome =
  | 'UNKNOWN'
  | 'PENDING_APPROVAL'
  | 'REJECTED';

export type ExactPrivateInviteHooks = {
  start: (telegramUserId: string) => Promise<void>;
  observeMembership: (telegramUserId: string, chatId: string) => Promise<void>;
  recordUnconfirmed: (outcome: UnconfirmedInviteJoinOutcome) => Promise<void>;
};

function inviteRpcCode(error: unknown) {
  if (!(error instanceof Error)) return '';
  const candidate = error as Error & { errorMessage?: string };
  return (
    /^\s*(?:\d+\s*:\s*)?([A-Z][A-Z_\d]*)\b/.exec(
      candidate.errorMessage ?? candidate.message,
    )?.[1] ?? ''
  );
}

function exactJoinedChannel(result: unknown) {
  if (!(result instanceof Api.ChatInviteAlready)) return null;
  const chat = result.chat;
  return (chat instanceof Api.Channel || chat instanceof Api.Chat) && !chat.left
    ? chat
    : null;
}

function rejectedInvite(code: string) {
  switch (code) {
    case 'INVITE_HASH_INVALID':
      return new BadRequestException('Telegram invite link is invalid.');
    case 'INVITE_HASH_EXPIRED':
      return new BadRequestException('Telegram invite link has expired.');
    case 'CHANNELS_TOO_MUCH':
      return new ConflictException(
        'The connected Telegram account has reached its channel limit.',
      );
    default:
      return null;
  }
}

function uncertainInvite() {
  return new ConflictException({
    code: 'TELEGRAM_PRIVATE_INVITE_OUTCOME_UNKNOWN',
    message:
      'Telegram has not confirmed membership yet. Check the same invite again.',
  });
}

function privateInviteReadUnavailable() {
  return new ServiceUnavailableException(
    'Telegram could not verify the private invite. Check it again later.',
  );
}

export class PrivateInvitePreDispatchSessionRevoked extends ServiceUnavailableException {
  constructor() {
    super('Reconnect this Telegram account before importing a private invite.');
  }
}

function privateInvitePreDispatchError(error: unknown) {
  if (isRevokedTelegramSessionError(error))
    return new PrivateInvitePreDispatchSessionRevoked();
  return rejectedInvite(inviteRpcCode(error)) ?? privateInviteReadUnavailable();
}

export async function importExactPrivateInvite(
  dependencies: InviteDependencies,
  params: InviteRequest,
  hooks: ExactPrivateInviteHooks,
) {
  const { inviteHash, expectedTelegramUserId } = params;
  const client = await borrowTelegramMtprotoForRequest((signal) =>
    dependencies.createClient(params, signal),
  ).catch((error: unknown) => {
    throw privateInvitePreDispatchError(error);
  });
  const request = (rpc: Api.AnyRequest, label: string) =>
    dependencies.withTimeout(
      sendResolvedTelegramRequestOnce(client, rpc),
      dependencies.telegramResolveTimeoutMs,
      label,
    );
  const check = () =>
    request(
      new Api.messages.CheckChatInvite({ hash: inviteHash }),
      'Telegram private invite check',
    );
  try {
    const users = await request(
      new Api.users.GetUsers({ id: [new Api.InputUserSelf()] }),
      'Telegram connection identity',
    ).catch((error: unknown) => {
      throw privateInvitePreDispatchError(error);
    });
    const user: unknown = Array.isArray(users) ? users[0] : null;
    if (
      !(user instanceof Api.User) ||
      user.id.toString() !== expectedTelegramUserId
    ) {
      throw new ConflictException({
        code: 'TELEGRAM_PRIVATE_INVITE_ACCOUNT_CHANGED',
        message: 'The current Telegram account could not be verified.',
      });
    }
    let response: unknown;
    try {
      response = await check();
    } catch (error) {
      throw privateInvitePreDispatchError(error);
    }
    let channel = exactJoinedChannel(response);
    const joinedNow = !channel;
    if (!channel) {
      if (
        !(
          response instanceof Api.ChatInvite ||
          response instanceof Api.ChatInvitePeek
        )
      ) {
        throw uncertainInvite();
      }
      if (params.readOnly) {
        throw new ConflictException({
          code: 'TELEGRAM_PRIVATE_INVITE_MEMBERSHIP_UNCONFIRMED',
          message: 'Telegram has not confirmed membership for this invitation.',
        });
      }
      await hooks.start(expectedTelegramUserId);
      try {
        await request(
          new Api.messages.ImportChatInvite({ hash: inviteHash }),
          'Telegram private invite join',
        );
      } catch (error) {
        const code = inviteRpcCode(error);
        if (code === 'INVITE_REQUEST_SENT') {
          await hooks.recordUnconfirmed('PENDING_APPROVAL');
          throw new ConflictException({
            code: 'TELEGRAM_PRIVATE_INVITE_PENDING_APPROVAL',
            message:
              'Join request was sent. Wait for approval and check the same invite again.',
          });
        }
        const rejected = rejectedInvite(code);
        if (rejected) {
          await hooks.recordUnconfirmed('REJECTED');
          throw rejected;
        }
        await hooks.recordUnconfirmed('UNKNOWN');
        throw uncertainInvite();
      }
      // Only this exact invite can verify which chat was joined. Updates can
      // contain multiple chats. Leave a resumable receipt if verification fails.
      try {
        channel = exactJoinedChannel(await check());
      } catch {
        await hooks.recordUnconfirmed('UNKNOWN');
        throw uncertainInvite();
      }
      if (!channel) {
        await hooks.recordUnconfirmed('UNKNOWN');
        throw uncertainInvite();
      }
    }
    await hooks.observeMembership(
      expectedTelegramUserId,
      channel.id.toString(),
    );
    const inviteLink = canonicalTelegramInviteLink(inviteHash);
    const described = await dependencies
      .describeEntity(client, channel, 'Telegram channel', {
        inviteLink,
        joinedByInvite: joinedNow,
      })
      .catch(() => {
        throw privateInviteReadUnavailable();
      });
    return { ...described, inviteLink, joinedByInvite: joinedNow };
  } finally {
    await dependencies.closeClient(client);
  }
}

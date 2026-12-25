import { Injectable } from '@nestjs/common';
import {
  TelegramAdvertiserChannelAccess,
  TelegramUserAccountStatus,
} from '@prisma/client';
import {
  normalizeClientLink,
  type TelegramAdvertiserChannelProblem,
} from '@telegram-system/shared';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import {
  TelegramInvitePreviewService,
  type TelegramChannelReference,
} from '@api/telegram/shared/invites/telegram-invite-preview';
import { telegramAccountCredentials } from '@api/telegram/shared/mtproto/telegram-account-credentials';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';

/** One person's click asks at most this many accounts, one after another. */
const MAX_ACCOUNTS = 5;
/** No new account is asked after this: the answer must beat the web's 30 s proxy limit. */
const BUDGET_MS = 8_000;

export type FoundClientChannel = {
  title?: string;
  photoUrl?: string | null;
  telegramChatId?: string | null;
  telegramChannelId?: string | null;
  /** Unknown when not every account could be asked. */
  access?: TelegramAdvertiserChannelAccess;
  problem?: TelegramAdvertiserChannelProblem;
};

function referenceOf(url: string): TelegramChannelReference | null {
  const link = normalizeClientLink(url);
  const invite = /^t\.me\/\+([\w-]+)$/.exec(link ?? '');
  if (invite) return { inviteHash: invite[1] };
  const name = /^t\.me\/([a-z][a-z\d_]{3,31})(?:[/?]|$)/.exec(link ?? '');
  return name ? { username: name[1] } : null;
}

/** What a client's link leads to: our own list first, then Telegram without joining. */
@Injectable()
export class TelegramAdvertiserChannelLookupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: TokenEncryptionService,
    private readonly previews: TelegramInvitePreviewService,
  ) {}

  async find(
    workspaceId: string,
    url: string,
    askTelegram = true,
  ): Promise<FoundClientChannel> {
    const reference = referenceOf(url);
    if (!reference) return { problem: 'NOT_TELEGRAM' };
    const own = await this.own(
      workspaceId,
      'username' in reference
        ? { username: { equals: reference.username, mode: 'insensitive' } }
        : {
            OR: [
              { inviteLink: { in: spellings(reference.inviteHash) } },
              {
                inviteLinks: {
                  some: { url: { in: spellings(reference.inviteHash) } },
                },
              },
            ],
          },
    );
    if (own || !askTelegram) return own ?? {};
    return this.ask(workspaceId, reference);
  }

  /** The channel in our own list by its chat; asks Telegram nothing. */
  ownByChat(workspaceId: string, telegramChatId: string) {
    return this.own(workspaceId, {
      telegramChatId: { in: [telegramChatId, `-100${telegramChatId}`] },
    });
  }

  private async ask(
    workspaceId: string,
    reference: TelegramChannelReference,
  ): Promise<FoundClientChannel> {
    const accounts = await this.prisma.telegramUserAccountIntegration.findMany({
      where: {
        workspaceId,
        isActive: true,
        status: TelegramUserAccountStatus.connected,
        sessionEncrypted: { not: null },
      },
      orderBy: [{ isPreferredInviteLinkAccount: 'desc' }, { id: 'asc' }],
      take: MAX_ACCOUNTS + 1,
      select: {
        apiId: true,
        apiHashEncrypted: true,
        apiHashIv: true,
        apiHashAuthTag: true,
        sessionEncrypted: true,
        sessionIv: true,
        sessionAuthTag: true,
      },
    });
    if (!accounts.length) return { problem: 'NO_ACCOUNT' };
    const deadline = Date.now() + BUDGET_MS;
    let found: FoundClientChannel | undefined;
    let problem: TelegramAdvertiserChannelProblem = 'UNAVAILABLE';
    let everyoneAsked = accounts.length <= MAX_ACCOUNTS;
    for (const account of accounts.slice(0, MAX_ACCOUNTS)) {
      if (Date.now() >= deadline) {
        everyoneAsked = false;
        break;
      }
      const seen = await this.previews.read(
        telegramAccountCredentials(this.encryption, account),
        reference,
        !found?.photoUrl,
      );
      if ('problem' in seen) {
        everyoneAsked = false;
        problem = seen.problem;
        // The link itself is bad, or Telegram asks to wait: another account changes nothing.
        if (problem !== 'UNAVAILABLE') break;
        continue;
      }
      const telegramChatId = normalizeTelegramChannelId(seen.telegramChatId);
      found = {
        title: seen.title,
        photoUrl: seen.photoUrl ?? found?.photoUrl ?? null,
        telegramChatId: telegramChatId ?? found?.telegramChatId ?? null,
      };
      const own =
        telegramChatId && (await this.ownByChat(workspaceId, telegramChatId));
      if (own) found = { ...found, ...own };
      if (seen.admin || own)
        return {
          ...found,
          access: seen.admin ? 'ADMIN' : own ? own.access : undefined,
        };
    }
    if (!found) return { problem };
    return { ...found, access: everyoneAsked ? 'NONE' : undefined };
  }

  private async own(
    workspaceId: string,
    where: NonNullable<
      Parameters<PrismaService['telegramChannel']['findFirst']>[0]
    >['where'],
  ) {
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { ...where, workspaceId, isActive: true, archivedAt: null },
      select: { id: true, title: true, photoUrl: true, telegramChatId: true },
    });
    if (!channel) return null;
    const admin = await this.prisma.telegramChannelAdminLink.findFirst({
      where: {
        workspaceId,
        telegramChannelId: channel.id,
        telegramUserAccountIntegration: {
          isActive: true,
          status: TelegramUserAccountStatus.connected,
        },
      },
      select: { id: true },
    });
    return {
      title: channel.title,
      photoUrl: channel.photoUrl,
      telegramChatId: normalizeTelegramChannelId(channel.telegramChatId),
      telegramChannelId: channel.id,
      access: admin ? ('ADMIN' as const) : ('NONE' as const),
    };
  }
}

const spellings = (hash: string) => [
  `https://t.me/+${hash}`,
  `https://t.me/joinchat/${hash}`,
];

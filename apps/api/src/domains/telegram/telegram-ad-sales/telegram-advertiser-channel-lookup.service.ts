import { Injectable } from '@nestjs/common';
import {
  Prisma,
  TelegramAdvertiserChannelAccess,
  TelegramSourceType,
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
import {
  claimPreview,
  findPreviewAccounts,
  pausePreview,
} from './telegram-channel-preview-accounts';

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

  /** `urls` all lead to one channel; a link that no longer works gives way to the next. */
  async find(
    workspaceId: string,
    urls: string[],
    askTelegram = true,
  ): Promise<FoundClientChannel> {
    const references = urls.flatMap((url) => referenceOf(url) ?? []);
    if (!references.length) return { problem: 'NOT_TELEGRAM' };
    for (const reference of references) {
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
      if (own) return own;
    }
    return askTelegram ? this.ask(workspaceId, references) : {};
  }

  /** The channel in our own list by its chat; asks Telegram nothing. */
  ownByChat(workspaceId: string, telegramChatId: string) {
    return this.own(workspaceId, {
      telegramChatId: { in: [telegramChatId, `-100${telegramChatId}`] },
    });
  }

  private async ask(
    workspaceId: string,
    references: TelegramChannelReference[],
  ): Promise<FoundClientChannel> {
    const { connected, free } = await findPreviewAccounts(
      this.prisma,
      workspaceId,
    );
    if (!free.length)
      return { problem: connected ? 'ACCOUNTS_PUBLISH' : 'NO_ACCOUNT' };
    const deadline = Date.now() + BUDGET_MS;
    const working = [...references];
    let found: FoundClientChannel | undefined;
    let problem: TelegramAdvertiserChannelProblem = 'LIMITED';
    let answers = 0;
    for (const { telegramUserId, ...account } of free.slice(0, MAX_ACCOUNTS)) {
      if (Date.now() >= deadline) break;
      if (!(await claimPreview(this.prisma, telegramUserId))) continue;
      while (working.length && Date.now() < deadline) {
        const seen = await this.previews.read(
          telegramAccountCredentials(this.encryption, account),
          working[0],
          !found?.photoUrl,
        );
        if ('problem' in seen) {
          problem = seen.problem;
          if (seen.problem === 'EXPIRED' || seen.problem === 'NOT_FOUND') {
            // Bad for every account, so nobody else is asked about it.
            working.shift();
            continue;
          }
          await pausePreview(
            this.prisma,
            telegramUserId,
            seen.problem === 'LIMITED' ? seen.waitSeconds : null,
          );
          break;
        }
        answers += 1;
        const telegramChatId = normalizeTelegramChannelId(seen.telegramChatId);
        found = {
          title: seen.title,
          photoUrl: seen.photoUrl ?? found?.photoUrl ?? null,
          telegramChatId: telegramChatId ?? found?.telegramChatId ?? null,
        };
        const own =
          telegramChatId && (await this.ownByChat(workspaceId, telegramChatId));
        if (own) found = { ...found, ...own };
        if (seen.admin) return { ...found, access: 'ADMIN' };
        if (own) return found;
        break;
      }
      if (!working.length) break;
    }
    if (!found) return { problem };
    // An account that publishes is not asked, so it may still be the admin.
    return { ...found, access: answers === connected ? 'NONE' : undefined };
  }

  private async own(
    workspaceId: string,
    where: Prisma.TelegramChannelWhereInput,
  ) {
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { ...where, workspaceId, isActive: true, archivedAt: null },
      select: { id: true, title: true, photoUrl: true, telegramChatId: true },
    });
    if (!channel) return null;
    return {
      title: channel.title,
      photoUrl: channel.photoUrl,
      telegramChatId: normalizeTelegramChannelId(channel.telegramChatId),
      telegramChannelId: channel.id,
      access: (await this.mayMakeLinks(workspaceId, channel.id))
        ? ('ADMIN' as const)
        : undefined,
    };
  }

  /** Only a right seen at the account proves access; its absence proves nothing. */
  private async mayMakeLinks(workspaceId: string, channelId: string) {
    const rights = await this.prisma.telegramChannelSourceAccess.findMany({
      where: {
        workspaceId,
        channelId,
        sourceType: TelegramSourceType.MTPROTO,
        canManageInviteLinks: true,
      },
      select: { sourceId: true },
    });
    if (!rights.length) return false;
    return Boolean(
      await this.prisma.telegramUserAccountIntegration.findFirst({
        where: {
          id: { in: rights.map((right) => right.sourceId) },
          workspaceId,
          isActive: true,
          status: TelegramUserAccountStatus.connected,
        },
        select: { id: true },
      }),
    );
  }
}

const spellings = (hash: string) => [
  `https://t.me/+${hash}`,
  `https://t.me/joinchat/${hash}`,
];
